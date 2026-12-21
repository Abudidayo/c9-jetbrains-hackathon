import { expect, it } from "vitest";
import type { components } from "../api/schema";
import lateMove from "./fixtures/invented-late-move.json";
import { indexRound } from "./frame";

type Player = components["schemas"]["PlayerSample"];

// Invented observations at unequal offsets on the same round clock.
const first: Player = { player_id: "wren", name: "Wren", team_id: "north", agent: "Sage",
  at: "2030-01-01T12:00:00.123456+01:00", previous_event_at: null, position: { x: 30, y: 10 }, alive: true, weapon: "Vandal",
  abilities: [{ id: "barrier_orb", charges: 2, missing: {} }], missing: {} };
const next: Player = { ...first, at: "2030-01-01T11:00:00.123464Z", position: { x: 10, y: 20 },
  agent: "Sova", abilities: [{ id: "shock_bolt", charges: 0, missing: {} }] };
const middle = "2030-01-01T11:00:00.123460Z";

function fromSamples(...players: Player[]) {
  return indexRound({ game_id: "invented-test", round_number: 1, players, events: [], missing: {}, alive: [], star_uses: [] });
}

it("interpolates world positions midway between alive samples and leaves the rest discrete", () => {
  const frame = fromSamples(first, next);
  expect(frame("2030-01-01T11:00:00.123455Z").players).toEqual([]);
  expect(frame(first.at).players[0]).toBe(first);
  expect(frame(middle).players[0]).toEqual({ ...first, position: { x: 20, y: 15 } });
  expect(frame(next.at).players[0]).toBe(next);
  expect(frame("2030-01-01T11:00:01Z").players[0]).toBe(next);
});

it("glides over the whole time between two recorded places in Smooth, and holds them in the other styles", () => {
  // Invented round with two position changes and an unchanged observation at 0:10.
  const start = { ...first, at: "2030-01-01T11:00:00Z" };
  const unchanged = "2030-01-01T11:00:10Z";
  const moved = { ...next, at: "2030-01-01T11:00:20Z", previous_event_at: unchanged };
  const frame = fromSamples(start, moved);
  // The player is already on the way at 0:05, half way at 0:10, and arrives at 0:20.
  const early = frame("2030-01-01T11:00:05Z").players[0].position!;
  expect(early.x).toBeLessThan(30);
  expect(early.x).toBeGreaterThan(20);
  expect(frame(unchanged).players[0]?.position).toEqual({ x: 20, y: 15 });
  expect(frame(moved.at).players[0]?.position).toEqual(moved.position);
  for (const movement of ["recorded", "routes"] as const) {
    expect(frame("2030-01-01T11:00:19.999999Z", movement).players[0]).toBe(start);
    expect(frame(moved.at, movement).players[0]).toBe(moved);
  }
});

it("glides toward a move Replay placed at another time, and marks that way unknown", () => {
  // These are the position and clock fields returned by the service for the invented late move.
  const frame = fromSamples(...lateMove.map(sample => ({ ...first, ...sample })));
  const late = frame("2026-01-01T12:00:24.999999Z");
  expect(late.players[0].position!.x).toBeCloseTo(50, 3);
  expect(late.motion?.get("wren")?.uncertain).toBe(true);
  expect(frame("2026-01-01T12:00:25Z").players[0].position).toEqual({ x: 50, y: 40 });
  expect(frame("2026-01-01T12:00:25Z").motion?.get("wren")?.uncertain).toBe(false);
  // Recorded spots hold the reported position until the move.
  expect(frame("2026-01-01T12:00:24.999999Z", "recorded").players[0].position).toEqual({ x: 20, y: 40 });
});

it("shows a killer and a spike carrier from their event until their own samples begin", () => {
  // Invented: Fern's first sample is Fern's own death. Moth's team isn't known.
  const at = (s: number) => `2030-01-01T12:00:0${s}Z`;
  const kill = (s: number, killer_id: string, victim_id: string) => ({
    kind: "kill" as const, at: at(s), time_recorded: true, killer_id, victim_id,
  });
  const dead = (s: number, player_id: string, team_id: string): Player => ({ ...first, player_id, team_id, at: at(s),
    name: null, agent: null, alive: false, weapon: null, position: null, abilities: null });
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, missing: {}, alive: [], star_uses: [],
    players: [dead(1, "wren", "north"), dead(3, "fern", "south")],
    roster: [
      { player_id: "fern", name: "Fern", team_id: "south", missing: {} },
      { player_id: "wren", name: "Wren", team_id: "north", missing: {} },
      { player_id: "kite", name: "Kite", team_id: "north", missing: {} },
      { player_id: "moth", name: "Moth", team_id: null, missing: {} },
    ],
    events: [
      kill(1, "fern", "wren"),
      { kind: "spike", at: at(2), time_recorded: true, action: "player-completed-pickupBomb", player_id: "kite", site_status: "not_a_plant", missing: {} },
      kill(3, "moth", "fern"),
      { kind: "spike", at: at(4), time_recorded: true, action: "player-completed-plantBomb", player_id: "kite", site_status: "no_position", missing: { site: "The planter's position was not recorded." } },
    ],
  });
  const status = (s: number) => frame(at(s)).players.map(p => [p.name, p.team_id, p.alive]).sort();
  expect(status(0)).toEqual([]);
  expect(status(1)).toEqual([["Fern", "south", null], ["Wren", "north", false]]);
  expect(status(2)).toEqual([["Fern", "south", null], ["Kite", "north", null], ["Wren", "north", false]]);
  expect(frame(at(2)).spike).toEqual({ kind: "carried", playerId: "kite" });
  expect(status(3)).toEqual([["Fern", "south", false], ["Kite", "north", null], ["Wren", "north", false]]);
});

it("follows the spike from player to player as the feed records it being picked up and dropped", () => {
  const at = (s: number) => `2030-01-01T12:00:0${s}Z`;
  const moved = (s: number, action: string, player_id: string, actor_position?: { x: number; y: number }) => ({
    kind: "spike" as const, at: at(s), time_recorded: true, action, player_id, actor_position, site_status: "not_a_plant" as const, missing: {},
  });
  const kill = (s: number, victim_id: string) => ({
    kind: "kill" as const, at: at(s), time_recorded: true, killer_id: "moth", victim_id,
  });
  const frame = indexRound({ game_id: "invented-test", round_number: 1, missing: {}, alive: [], star_uses: [], players: [], roster: [],
    events: [
      moved(1, "player-pickedUp-item", "wren"),
      moved(2, "player-dropped-item", "wren", { x: 30, y: 10 }),
      moved(3, "player-pickedUp-item", "kite"),
      // Killed while carrying it: the drop can be recorded after the kill, with the place, or not at all.
      kill(4, "kite"),
      moved(5, "player-dropped-item", "kite", { x: 10, y: 20 }),
      moved(6, "player-pickedUp-item", "fern"),
      kill(7, "wren"),
      kill(8, "fern"),
    ] });
  expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(second => frame(at(second)).spike)).toEqual([
    { kind: "unknown" },
    { kind: "carried", playerId: "wren" },
    { kind: "dropped", actorPosition: { x: 30, y: 10 } },
    { kind: "carried", playerId: "kite" },
    { kind: "dropped" },
    { kind: "dropped", actorPosition: { x: 10, y: 20 } },
    { kind: "carried", playerId: "fern" },
    { kind: "carried", playerId: "fern" },
    { kind: "dropped" },
  ]);
});

it("shows a killer until their first sample takes over, including at its exact time", () => {
  const killed = "2030-01-01T12:00:01Z";
  const recorded = "2030-01-01T12:00:03Z";
  const sample = { ...first, at: recorded };
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, missing: {}, alive: [], star_uses: [], players: [sample],
    roster: [{ player_id: sample.player_id, name: "Wren", team_id: "north", missing: {} }],
    events: [killed, recorded].map(at => ({ kind: "kill", at, time_recorded: true, killer_id: sample.player_id, victim_id: "fern" })),
  });
  expect(frame("2030-01-01T12:00:00Z").players).toEqual([]);
  const reason = "No record of this player yet in this round.";
  for (const at of [killed, "2030-01-01T12:00:02.999999Z"]) {
    expect(frame(at).players).toMatchObject([{ name: "Wren", team_id: "north", alive: null, position: null, agent: null,
      weapon: null, abilities: null, missing: { alive: reason, weapon: reason, abilities: reason } }]);
  }
  expect(frame(recorded).players).toEqual([sample]);
});

it("gives a sample without a name the last name the game recorded for that player", () => {
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, events: [], missing: {}, alive: [], star_uses: [],
    players: [{ ...first, name: null, missing: { name: "Not recorded.", position: "Invented reason." } },
      { ...first, player_id: "moth", name: " " }],
    roster: [{ player_id: "wren", name: "Wren", team_id: "north", missing: {} },
      { player_id: "moth", name: null, team_id: "north", missing: {} }],
  });
  const [wren, moth] = frame(first.at).players;
  expect(wren).toMatchObject({ name: "Wren", missing: { position: "Invented reason." } });
  expect(wren.missing).not.toHaveProperty("name");
  expect(moth.name).toBe(" ");
});

it("interpolates toward the last player sample at a shared time", () => {
  // Invented round with an unchanged event at 0:10 and two player changes at 0:20.
  const start = { ...first, at: "2030-01-01T11:00:00Z" };
  const abilityChange = {
    ...start, at: "2030-01-01T11:00:20Z", previous_event_at: "2030-01-01T11:00:10Z",
    abilities: [{ id: "barrier_orb", charges: 1, missing: {} }],
  };
  const moved = { ...abilityChange, position: next.position };
  const frame = fromSamples(start, abilityChange, moved);

  expect(frame("2030-01-01T11:00:10Z").players[0]?.position).toEqual({ x: 20, y: 15 });
  expect(frame(moved.at).players[0]?.position).toEqual(moved.position);
  expect(frame(moved.at).players[0]?.abilities).toEqual(moved.abilities);
});

it("goes to the last place recorded at a time, and marks the way unknown when Replay placed an event there", () => {
  // Invented round: Wren moves at 0:10. The next event has no time of its own, so it takes 0:10 and follows the move.
  const start = { ...first, at: "2030-01-01T11:00:00Z" };
  const moved = { ...start, at: "2030-01-01T11:00:10Z", previous_event_at: start.at, position: next.position };
  const placed = { ...moved, previous_event_at: moved.at, position: { x: 50, y: 60 } };
  const frame = fromSamples(start, moved, placed);

  expect(frame("2030-01-01T11:00:05Z").players[0]?.position).toEqual({ x: 40, y: 35 });
  expect(frame("2030-01-01T11:00:05Z").motion?.get("wren")?.uncertain).toBe(true);
  expect(frame(moved.at).players[0]).toBe(placed);
  expect(frame("2030-01-01T11:00:05Z", "recorded").players[0]).toBe(start);
});

it("moves a player to where they were last seen alive when they die at that same time", () => {
  // Invented round: two reports at 0:10. One moves Wren, and the next one reports Wren dead there.
  const start = { ...first, at: "2030-01-01T11:00:00Z" };
  const moved = { ...next, at: "2030-01-01T11:00:10Z", previous_event_at: start.at };
  const dead = { ...moved, alive: false };
  const frame = fromSamples(start, moved, dead);

  expect(frame("2030-01-01T11:00:05Z").players[0]).toEqual({ ...start, position: { x: 20, y: 15 } });
  expect(frame(dead.at).players[0]).toBe(dead);
  expect(frame("2030-01-01T11:00:11Z").players[0]).toBe(dead);
});

it("glides a player to where a report says they died, and marks that way unknown", () => {
  const frame = fromSamples(first, { ...next, alive: false });
  expect(frame(middle).players[0]).toEqual({ ...first, position: { x: 20, y: 15 } });
  expect(frame(middle).motion?.get("wren")?.uncertain).toBe(true);
});

it.each([
  { description: "from a death", from: { ...first, alive: false }, to: next },
  { description: "with unknown alive status", from: first, to: { ...next, alive: null } },
  { description: "into a missing position", from: first, to: { ...next, position: null } },
  { description: "from a missing position", from: { ...first, position: null }, to: next },
])("holds the latest sample $description", ({ from, to }) => {
  const frame = fromSamples(from, to);
  expect(frame(middle).players[0]).toBe(from);
  expect(frame(next.at).players[0]).toBe(to);
});

it("moves a revived player on from where they were revived", () => {
  // Invented round: Wren dies at A at 0:10, is revived there at 0:12 and is recorded six metres away at 0:16.
  const at = (s: number) => `2030-01-01T11:00:${String(s).padStart(2, "0")}Z`;
  const start = { ...first, at: at(0) };
  const dead = { ...start, at: at(10), previous_event_at: at(0), alive: false };
  const revived = { ...dead, at: at(12), previous_event_at: at(10), alive: true };
  const moved = { ...revived, at: at(16), previous_event_at: at(12), position: { x: 630, y: 10 } };
  const frame = fromSamples(start, dead, revived, moved);

  expect(frame(at(11)).players[0]).toBe(dead);
  expect(frame(at(12)).players[0].position).toEqual(first.position);
  const walking = frame(at(14));
  expect(walking.players[0].position!.x).toBeGreaterThan(200);
  expect(walking.players[0].position!.x).toBeLessThan(500);
  expect(walking.motion?.get("wren")?.uncertain).toBe(false);
  // Recorded spots and Routes keep one trail place for the place of death and revival.
  for (const movement of ["recorded", "routes"] as const) {
    expect(frame(at(14), movement).players[0]).toBe(revived);
    expect(frame(at(16), movement).motion?.get("wren")?.trail.map(spot => spot.position)).toEqual([first.position]);
  }
});

it("gives each team the service's count of who is alive at the frame's time, as playback and scrubbing move it", () => {
  type Count = components["schemas"]["TeamAlive"];
  const counted = "the team's players the Replay shows at this moment" as const;
  const count = (at: string, team_id: string, players: number, alive: number | null): Count =>
    ({ at, team_id, players, alive, counted_over: counted, missing: alive === null ? { alive: "Invented reason." } : {} });
  const alive = [
    count("2030-01-01T11:00:01Z", "north", 2, 2), count("2030-01-01T11:00:01Z", "south", 1, 1),
    count("2030-01-01T11:00:05Z", "north", 2, 1), count("2030-01-01T11:00:09Z", "south", 1, null),
  ];
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, players: [], events: [], missing: {}, alive, star_uses: [],
  });
  const counts = (at: string) => Object.fromEntries([...frame(at).alive].map(([team, entry]) => [team, entry.alive]));
  expect(counts("2030-01-01T11:00:00Z")).toEqual({});
  expect(counts("2030-01-01T11:00:01Z")).toEqual({ north: 2, south: 1 });
  expect(counts("2030-01-01T11:00:04.999999Z")).toEqual({ north: 2, south: 1 });
  expect(counts("2030-01-01T11:00:05Z")).toEqual({ north: 1, south: 1 });
  expect(counts("2030-01-01T11:00:10Z")).toEqual({ north: 1, south: null });
  // Scrubbing back gives the earlier count again.
  expect(counts("2030-01-01T11:00:02Z")).toEqual({ north: 2, south: 1 });
});

it("gives each player with Astra's stars the service's count of what they did with them by the frame's time", () => {
  type Uses = components["schemas"]["StarUses"];
  const counted = "the uses the match data recorded for this player from the round's start to this moment" as const;
  const uses = (at: string, placed: number | null, nebula: number): Uses => ({
    at, player_id: "vega", placed, gravity_well: 0, nova_pulse: 0, nebula_or_dissipate: nebula, counted_over: counted,
    missing: placed === null ? { placed: "Invented reason." } : {},
  });
  const star_uses = [uses("2030-01-01T11:00:01Z", 0, 0), uses("2030-01-01T11:00:03Z", 1, 0),
    uses("2030-01-01T11:00:08Z", 1, 1), uses("2030-01-01T11:00:12Z", null, 1)];
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, players: [], events: [], missing: {}, alive: [], star_uses,
  });
  const placed = (at: string) => [frame(at).stars?.get("vega")?.placed, frame(at).stars?.get("vega")?.nebula_or_dissipate];
  expect(frame("2030-01-01T11:00:00Z").stars?.has("vega")).toBe(false);
  expect(placed("2030-01-01T11:00:02Z")).toEqual([0, 0]);
  expect(placed("2030-01-01T11:00:09Z")).toEqual([1, 1]);
  expect(placed("2030-01-01T11:00:12Z")).toEqual([null, 1]);
  // Scrubbing back gives the earlier count again.
  expect(placed("2030-01-01T11:00:04Z")).toEqual([1, 0]);
});
