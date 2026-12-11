import { describe, expect, it } from "vitest";
import { getMapByName } from "../../map";
import { mapProjection } from "../../map/projection";
import type { Drawing } from "../draw/drawings";
import { heatWords, snapshotOf, type ReviewNow } from "./describe";
import { boxOf, drawingsIn, NOTE_WIDTH, overlaps, placeNote, regionOf, type Rect } from "./snapshotView";

const ascent = getMapByName("Ascent")!;
const projection = mapProjection(ascent, "attacker");
const screen: Rect = { left: 0, top: 80, right: 1440, bottom: 900 };
const rect = (left: number, top: number, width: number, height: number): Rect =>
  ({ left, top, right: left + width, bottom: top + height });

describe("placeNote", () => {
  it.each([
    ["a part of the side panel, on its left", rect(1000, 300, 400, 280), "left" as const],
    ["a box on the map, on its right", rect(300, 300, 300, 200), "right" as const],
    ["a box at the right edge, on its left", rect(900, 200, 500, 300), "right" as const],
    ["a box as wide as the screen, below it", rect(20, 100, 1400, 300), "right" as const],
    ["a box as wide as the screen at the bottom, above it", rect(20, 500, 1400, 380), "right" as const],
  ])("never covers %s", (_, pick, prefer) => {
    const place = placeNote(pick, 420, screen, prefer);
    const note = { left: place.left, top: place.top, right: place.left + place.width, bottom: place.top + Math.min(420, place.maxHeight) };
    expect(place.clear).toBe(true);
    expect(overlaps(note, pick)).toBe(false);
    expect(note.left).toBeGreaterThanOrEqual(screen.left);
    expect(note.right).toBeLessThanOrEqual(screen.right);
    expect(note.top).toBeGreaterThanOrEqual(screen.top);
    expect(note.bottom).toBeLessThanOrEqual(screen.bottom);
  });

  it("prefers the side it is asked for, at full width when there is room", () => {
    const pick = rect(600, 300, 200, 200);
    expect(placeNote(pick, 400, screen, "left")).toMatchObject({ left: 600 - 16 - NOTE_WIDTH, width: NOTE_WIDTH });
    expect(placeNote(pick, 400, screen, "right")).toMatchObject({ left: 816, width: NOTE_WIDTH });
  });

  it("narrows to the room beside the pick, down to 360 pixels", () => {
    const place = placeNote(rect(420, 300, 400, 200), 400, screen, "left");
    expect(place.left).toBe(12);
    expect(place.width).toBe(420 - 16 - 12);
  });

  it("says so when no side has room, rather than pretending to be clear", () => {
    const small: Rect = { left: 0, top: 0, right: 700, bottom: 500 };
    expect(placeNote(rect(20, 20, 660, 460), 400, small, "right").clear).toBe(false);
  });
});

describe("regions", () => {
  it("keeps a box on the board through game units and back", () => {
    const box = { x: 100, y: 600, width: 300, height: 200 };
    const back = boxOf(regionOf(box, projection), projection);
    expect(back.x).toBeCloseTo(box.x);
    expect(back.y).toBeCloseTo(box.y);
    expect(back.width).toBeCloseTo(box.width);
    expect(back.height).toBeCloseTo(box.height);
  });

  it("keeps the drawings that show in the box, a label's plate included", () => {
    const point = (x: number, y: number) => projection.unproject({ x, y });
    const line = (id: string, x: number, y: number): Drawing =>
      ({ id, kind: "Line", colour: "White", size: "Medium", points: [point(x, y), point(x + 20, y + 20)] });
    const label: Drawing = { id: "label", kind: "Text", colour: "White", size: "Medium", points: [point(430, 500)], label: "Invented" };
    const kept = drawingsIn([line("inside", 200, 650), line("outside", 800, 100), label], { x: 100, y: 600, width: 300, height: 200 }, projection);
    expect(kept.map((drawing) => drawing.id)).toEqual(["inside", "label"]);
  });
});

describe("titles", () => {
  const heatmap = { team_id: "a", player_id: null, side: "attacker" as const, part: null, kind: "positions" as const, rounds: null, other_games: [] };
  const now: ReviewNow = {
    heatmap,
    map: { mapName: "Ascent", drawings: [], shows: { kind: "replay_map", round_number: 7, seconds: 32.6 } },
  };

  it("names a box by the place in it, with the round and the moment", () => {
    const taken = snapshotOf({ part: "map", box: { x: 0, y: 0, width: 1024, height: 1024 } }, now)!;
    expect(taken.title).toMatch(/^Map - [A-Z].*, round 7, 0:32$/);
    expect(snapshotOf({ part: "map" }, now)!.title).toBe("Map - Ascent, round 7, 0:32");
  });

  it("says what a heat map shows in a coach's words, with no count", () => {
    expect(heatWords(heatmap, "North")).toBe("where North were on attack");
    expect(heatWords({ ...heatmap, player_id: "ana", kind: "kills", side: "defender" }, "Ana")).toBe("Ana's kills on defense");
    expect(snapshotOf({ part: "heat_player", playerId: "ana", name: "Ana" }, now)).toEqual({
      title: "Heatmap - Ana, positions on attack",
      view: { kind: "heat_player", heatmap: { ...heatmap, player_id: "ana" } },
    });
  });

  it("names a duel and a team's buy", () => {
    expect(snapshotOf({ part: "duel", row: "ana", col: "cy", name: "Ana vs Cy" }, now)!.title).toBe("Duels - Ana vs Cy");
    expect(snapshotOf({ part: "economy_team", teamId: "b", round: 4, name: "South" }, now)!.title)
      .toBe("Economy - South bought, round 4");
  });

  it("takes no map when the map is unknown", () => {
    expect(snapshotOf({ part: "map" }, { ...now, map: { ...now.map!, mapName: "Nowhere" } })).toBeNull();
  });
});
