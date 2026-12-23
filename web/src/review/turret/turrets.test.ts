import { describe, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { timestampMicros } from "../../api/timestamps";
import type { Floor } from "../../map/floor";
import type { Timeline } from "../../map/frame";
import type { MapInfo } from "../../map/types";
import { estimateFacing, turretFacing, turretPlacements, turretsAt } from "./turrets";

// Invented Turrets: Juno (coach team) puts down two, Pike (opponent) one, and one use's time is not recorded.
const at = (second: number) => `2030-01-01T12:00:${String(second).padStart(2, "0")}Z`;
const turret = (second: number, player = "juno", extra: Partial<components["schemas"]["Cast"]> = {}) => ({
  at: at(second), kind: "cast" as const, time_recorded: true, player_id: player, ability_id: "turret",
  screen_deploy: false, charges_left: 0, cast_position: { x: 1000 + second, y: 2000 }, cast_direction: null,
  position_source: "supplement" as const, missing: {}, ...extra,
});
const sample = (player: string, team: string, name: string) => ({
  at: at(0), previous_event_at: null, player_id: player, agent: "Killjoy", name, team_id: team,
  position: { x: 0, y: 0 }, alive: true, abilities: null, weapon: null, missing: {},
});
const timeline = (events: Timeline["events"]): Timeline => ({
  game_id: "practice", round_number: 1, missing: {}, alive: [], star_uses: [], events,
  players: [sample("juno", "blue", "Juno"), sample("pike", "red", "Pike")],
});

describe("turretPlacements", () => {
  it("keeps each Turret until the same player's next one, and drops uses with no recorded time", () => {
    const first = turret(5);
    const second = turret(40);
    const theirs = turret(20, "pike");
    const untimed = turret(10, "juno", { time_recorded: false });
    const placements = turretPlacements(timeline([second, theirs, untimed, first]), "blue");
    expect(placements.map(({ cast, team, name }) => [cast, team, name])).toEqual([
      [first, "coach", "Juno"], [theirs, "opponent", "Pike"], [second, "coach", "Juno"],
    ]);
    expect(placements[0].until).toBe(timestampMicros(second.at));
    expect(placements[1].until).toBe(Infinity);
    expect(turretsAt(placements, timestampMicros(at(4)))).toEqual([]);
    expect(turretsAt(placements, timestampMicros(at(30))).map(({ cast }) => cast)).toEqual([first, theirs]);
    expect(turretsAt(placements, timestampMicros(at(59))).map(({ cast }) => cast)).toEqual([theirs, second]);
  });

  it("ends a Turret at the player's next one even when that one's position is not recorded", () => {
    const lost = turret(30, "juno", { cast_position: null });
    const placements = turretPlacements(timeline([turret(5), lost]), "blue");
    expect(turretsAt(placements, timestampMicros(at(45))).map(({ cast }) => cast)).toEqual([lost]);
  });

  it("uses the roster when a player sample leaves out their name or team", () => {
    const data = timeline([turret(5)]);
    data.players = [sample("juno", "", "  ")];
    data.roster = [{ player_id: "juno", team_id: "blue", name: "Juno", missing: {} }];
    expect(turretPlacements(data, "blue")[0]).toMatchObject({ name: "Juno", team: "coach", agent: "Killjoy" });
  });

  it("ignores every other ability", () => {
    expect(turretPlacements(timeline([turret(5, "juno", { ability_id: "alarmbot" })]), "blue")).toEqual([]);
  });
});

// An invented map whose game y runs left to right over the picture and game x top to bottom, 10 000 units a side.
const map: MapInfo = { id: "invented", name: "Invented", xMultiplier: 1e-4, yMultiplier: 1e-4, xScalarToAdd: 0,
  yScalarToAdd: 0, callouts: [] };
function picture(isFloor: (column: number, row: number) => boolean, size = 128): Floor {
  const alpha = new Uint8ClampedArray(size * size);
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++)
    alpha[row * size + column] = isFloor(column, row) ? 255 : 0;
  return { size, alpha };
}

describe("estimateFacing", () => {
  it("faces away from a wall beside the spot, as a direction in game units", () => {
    // A wall down the left of the picture, 640 game units to the spot's left.
    const facing = estimateFacing({ x: 5000, y: 1500 }, map, picture(column => column >= 11));
    expect(facing!.x).toBeCloseTo(0, 5);
    expect(facing!.y).toBeCloseTo(1, 5);
  });

  it("faces out of a corner, between its two walls", () => {
    const facing = estimateFacing({ x: 1500, y: 1500 }, map, picture((column, row) => column >= 11 && row >= 11));
    expect(Math.atan2(facing!.y, facing!.x) * 180 / Math.PI).toBeCloseTo(45, 0);
  });

  it("favours the room at a T-junction over longer but narrow sightlines on either side", () => {
    // The floor spans 100 metres. At the junction a 2 m corridor opens into a 30 m wide room, 20 m deep.
    const floor = picture((column, row) => {
      const across = (column + .5) / 5 - 50;
      const ahead = (row + .5) / 5 - 50;
      return Math.abs(ahead) < 1 || (ahead >= 0 && ahead < 20 && Math.abs(across) < 15);
    }, 500);
    const facing = estimateFacing({ x: 5000, y: 5000 }, map, floor);
    expect(facing?.x).toBeGreaterThan(.99);
  });

  it.each([250, 500, 1000])("keeps a broad room's facing past a shallow wall bump at resolution %i", size => {
    // A 30 m wide, 20 m deep room with a 2 m wide bump extending 1 m from its far wall.
    const floor = picture((column, row) => {
      const across = Math.abs((column + .5) * 100 / size - 50);
      const ahead = (row + .5) * 100 / size - 50;
      return ahead >= 0 && across < 15 && ahead < (across < 1 ? 19 : 20);
    }, size);
    expect(estimateFacing({ x: 5000, y: 5000 }, map, floor)?.x).toBeGreaterThan(.99);
  });

  it.each([250, 500, 512, 1000])("recognises twin passages near the ray limit at resolution %i", size => {
    // A 23 m deep room with two 4 m passages extending another 10 m, or a shallow 1 m recess.
    function room(extraDepth: number) {
      return picture((column, row) => {
        const across = Math.abs((column + .5) * 100 / size - 50);
        const ahead = (row + .5) * 100 / size - 50;
        const opening = across >= 5 && across < 9;
        return ahead >= 0 && across < 15 && ahead < 23 + (opening ? extraDepth : 0);
      }, size);
    }
    const spot = { x: 5000, y: 5000 };
    expect(estimateFacing(spot, map, room(10))).toBeNull();
    expect(estimateFacing(spot, map, room(1))?.x).toBeGreaterThan(.99);
  });

  it("leaves facing unknown when a divider splits the room just inside the ray limit", () => {
    const floor = picture((column, row) => {
      const across = Math.abs((column + .5) / 5 - 50);
      const ahead = (row + .5) / 5 - 50;
      return ahead >= 0 && across < 15 && (ahead < 23.5 || across >= 1);
    }, 500);
    expect(estimateFacing({ x: 5000, y: 5000 }, map, floor)).toBeNull();
  });

  it.each([
    { depth: 24, inner: 9, outer: 13 },
    { depth: 23.5, inner: 10, outer: 15 },
  ])("checks both passages beyond the 25 m ray limit at depth $depth", ({ depth, inner, outer }) => {
    const floor = picture((column, row) => {
      const across = Math.abs((column + .5) / 5 - 50);
      const ahead = (row + .5) / 5 - 50;
      return ahead >= 0 && across < 15 && (ahead < depth || (across >= inner && across < outer && ahead < depth + 10));
    }, 500);
    expect(estimateFacing({ x: 5000, y: 5000 }, map, floor)).toBeNull();
  });

  it.each([
    { size: 500, degrees: 0, width: 3 },
    { size: 512, degrees: 0, width: 3 },
    { size: 512, degrees: 30, width: 4 },
  ])("spots angled exits at $degrees degrees on a $size pixel floor", ({ size, degrees, width }) => {
    const angle = degrees * Math.PI / 180;
    const floor = picture((column, row) => {
      const x = (column + .5) * 100 / size - 50;
      const y = (row + .5) * 100 / size - 50;
      const across = Math.abs(x * Math.cos(angle) - y * Math.sin(angle));
      const ahead = x * Math.sin(angle) + y * Math.cos(angle);
      return ahead >= 0 && across < 15 && (ahead < 24 || (across >= 9 && across < 9 + width && ahead < 34));
    }, size);
    expect(estimateFacing({ x: 5000, y: 5000 }, map, floor)).toBeNull();
  });

  it("does not point between two equally open passages at the far corners of a room", () => {
    const floor = picture((column, row) => {
      const across = Math.abs((column + .5) / 5 - 50);
      const ahead = (row + .5) / 5 - 50;
      return ahead >= 0 && across < 8 && (ahead < 7 || (across >= 5 && ahead < 12));
    }, 500);
    expect(estimateFacing({ x: 5000, y: 5000 }, map, floor)).toBeNull();
  });

  it("does not aim at the far wall of a corridor with equally open ends", () => {
    // The spot sits a metre from one wall and six from the other. Both ends are open for the full 25 metres.
    expect(estimateFacing({ x: 5000, y: 5000 }, map, picture((_, row) => row >= 63 && row < 72))).toBeNull();
  });

  it("gives no facing in the open, off the floor, or where no way is clearly the most open", () => {
    expect(estimateFacing({ x: 5000, y: 5000 }, map, picture(() => true))).toBeNull();
    expect(estimateFacing({ x: 5000, y: 500 }, map, picture(column => column >= 11))).toBeNull();
    // The middle of a corridor running across the picture: as open one way as the other.
    expect(estimateFacing({ x: 5000, y: 5000 }, map, picture((_, row) => Math.abs(row - 64) < 4))).toBeNull();
  });
});

describe("turretFacing", () => {
  const floor = picture(column => column >= 11);
  it("is her recorded aim first, then the estimate from the walls, then unknown", () => {
    const aim = { x: 1, y: 0 };
    expect(turretFacing(turret(5, "juno", { cast_direction: aim }), map, floor)).toEqual({ kind: "aimed", direction: aim });
    expect(turretFacing(turret(5, "juno", { cast_position: { x: 5000, y: 1500 } }), map, floor).kind).toBe("estimated");
    expect(turretFacing(turret(5, "juno", { cast_direction: { x: 0, y: 0 }, cast_position: { x: 5000, y: 1500 } }),
      map, floor).kind).toBe("estimated");
    expect(turretFacing(turret(5), map, null)).toEqual({ kind: "unknown" });
    expect(turretFacing(turret(5, "juno", { cast_position: null }), map, floor)).toEqual({ kind: "unknown" });
  });
});
