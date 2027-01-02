import { describe, expect, it } from "vitest";
import { getMapByName } from "../../map";
import { mapProjection } from "../../map/projection";
import type { Drawing } from "../draw/drawings";
import { heatWords, snapshotOf, type ReviewNow } from "./describe";
import { MAP_SIZE } from "../../map/projection";
import {
  boxOf, dragBox, drawingsIn, NOTE_WIDTH, overlaps, placeNote, regionOf, SMALLEST_SIDE, type Rect,
} from "./snapshotView";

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
    expect(place.cramped).toBe(false);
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

  // A review 700 by 500 pixels, with the whole map picked: no side has the usual room.
  const small: Rect = { left: 0, top: 0, right: 700, bottom: 500 };
  it.each([
    ["leaves a column on the right", rect(20, 20, 400, 460)],
    ["leaves a column on the left", rect(280, 20, 400, 460)],
    ["leaves a row below", rect(20, 20, 660, 250)],
    ["leaves a row above", rect(20, 230, 660, 250)],
  ])("never covers a pick that %s of a small review, and takes the most room left", (_, pick) => {
    for (const prefer of ["left", "right"] as const) {
      for (const height of [200, 420, 900]) {
        const place = placeNote(pick, height, small, prefer);
        const shown = Math.min(height, place.maxHeight);
        const note = { left: place.left, top: place.top, right: place.left + place.width, bottom: place.top + shown };
        expect(place.cramped).toBe(true);
        expect(overlaps(note, pick)).toBe(false);
        expect(note.left).toBeGreaterThanOrEqual(small.left);
        expect(note.right).toBeLessThanOrEqual(small.right);
        expect(note.top).toBeGreaterThanOrEqual(small.top);
        expect(note.bottom).toBeLessThanOrEqual(small.bottom);
      }
    }
  });

  it("puts a cramped note in the biggest room left", () => {
    // 252 pixels are left on the right and 0 below: the note goes on the right, as tall as the review.
    const place = placeNote(rect(20, 20, 400, 460), 420, small, "left");
    expect(place).toMatchObject({ left: 436, width: 700 - 12 - 436, top: 20, maxHeight: 476 });
  });

  it.each([
    ["fills most of it", rect(20, 20, 660, 460)],
    ["leaves a thin strip on the right", rect(20, 20, 520, 460)],
    ["leaves a thin strip on the left", rect(160, 20, 520, 460)],
    ["leaves a thin strip below", rect(20, 20, 660, 380)],
    ["leaves a thin strip above", rect(20, 110, 660, 380)],
    ["is a square in the middle", rect(110, 20, 480, 460)],
  ])("lies over a pick that %s of a small review, where no room is big enough to type in", (_, pick) => {
    for (const height of [200, 420, 900]) {
      const place = placeNote(pick, height, small, "right");
      const shown = Math.min(height, place.maxHeight);
      // At its usual size, with its picture, at the foot of the review.
      expect(place).toMatchObject({ width: NOTE_WIDTH, maxHeight: 476, cramped: false });
      expect(place.top + shown).toBe(small.bottom - 12);
      expect(place.top).toBeGreaterThanOrEqual(12);
      expect(place.left).toBeGreaterThanOrEqual(12);
      expect(place.left + place.width).toBeLessThanOrEqual(small.right - 12);
    }
  });
});

describe("dragBox", () => {
  const side = SMALLEST_SIDE;

  it("is a click when the drag is short both ways", () => {
    expect(dragBox({ x: 100, y: 100 }, { x: 110, y: 90 })).toBeNull();
  });

  it("gives a straight drag a height, around the line, so the box always has an area", () => {
    expect(dragBox({ x: 100, y: 300 }, { x: 500, y: 300 })).toEqual({ x: 100, y: 300 - side / 2, width: 400, height: side });
    expect(dragBox({ x: 200, y: 700 }, { x: 200, y: 100 })).toEqual({ x: 200 - side / 2, y: 100, width: side, height: 600 });
  });

  it("makes a short side long enough for its picture to be read", () => {
    expect(dragBox({ x: 300, y: 300 }, { x: 340, y: 330 }))
      .toEqual({ x: 320 - side / 2, y: 315 - side / 2, width: side, height: side });
  });

  it("keeps a widened box on the board", () => {
    expect(dragBox({ x: 0, y: 0 }, { x: 400, y: 0 })).toEqual({ x: 0, y: 0, width: 400, height: side });
    expect(dragBox({ x: 400, y: MAP_SIZE }, { x: 0, y: MAP_SIZE }))
      .toEqual({ x: 0, y: MAP_SIZE - side, width: 400, height: side });
  });

  it("keeps a box dragged both ways as it is", () => {
    expect(dragBox({ x: 500, y: 400 }, { x: 100, y: 100 })).toEqual({ x: 100, y: 100, width: 400, height: 300 });
  });

  it("always makes a region the service takes: a width and a height in game units", () => {
    const region = regionOf(dragBox({ x: 100, y: 300 }, { x: 500, y: 300 })!, projection);
    expect(region.x_max).toBeGreaterThan(region.x_min);
    expect(region.y_max).toBeGreaterThan(region.y_min);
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

  const point = (x: number, y: number) => projection.unproject({ x, y });
  const ids = (drawings: Drawing[]) => drawings.map((drawing) => drawing.id);

  it("keeps the drawings that show in the box, a label's plate included", () => {
    const line = (id: string, x: number, y: number): Drawing =>
      ({ id, kind: "Line", colour: "White", size: "Medium", points: [point(x, y), point(x + 20, y + 20)] });
    // Left of the middle, a text's plate reaches right from its point: into the box from just left of it.
    const label: Drawing = { id: "label", kind: "Text", colour: "White", size: "Medium", points: [point(60, 700)], label: "Invented" };
    const far: Drawing = { id: "far", kind: "Text", colour: "White", size: "Medium", points: [point(430, 500)], label: "Invented" };
    const kept = drawingsIn([line("inside", 200, 650), line("outside", 800, 100), label, far], { x: 100, y: 600, width: 300, height: 200 }, projection, 1);
    expect(ids(kept)).toEqual(["inside", "label"]);
  });

  it("leaves out a text whose plate, as drawn on the map, is wholly outside the box", () => {
    // The plate is guessed generously when it can't be measured: wide enough to reach into the box.
    const label: Drawing = { id: "label", kind: "Text", colour: "White", size: "Medium", points: [point(60, 700)], label: "Hold this line" };
    const box = { x: 160, y: 600, width: 300, height: 200 };
    expect(ids(drawingsIn([label], box, projection, 1))).toEqual(["label"]);
    const drawn = new Map([["label", { x: 60, y: 690, width: 92, height: 21 }]]);
    expect(ids(drawingsIn([label], box, projection, 1, null, drawn))).toEqual([]);
    expect(ids(drawingsIn([label], { ...box, x: 140 }, projection, 1, null, drawn))).toEqual(["label"]);
  });

  it("keeps a cropped sight line without the Vision icon, up to the first wall", () => {
    const marker: Drawing = { id: "watch", kind: "Vision", colour: "Teal", size: "Thick", label: "Watch",
      points: [point(512, 800), point(512, 750)] };
    const box = { x: 448, y: 540, width: 128, height: 128 };
    expect(drawingsIn([marker], box, projection, 1)).toEqual([marker]);
    expect(drawingsIn([marker], { ...box, y: 100 }, projection, 1)).toEqual([]);
    const floor = { size: 512, alpha: new Uint8ClampedArray(512 * 512).fill(255) };
    const far = { ...box, y: 100 };
    expect(drawingsIn([marker], far, projection, 1, floor)).toEqual([marker]);
    // A wall across the centre of the board cuts off the far box but leaves the near one visible.
    const turned = projection.rotation === 90 || projection.rotation === 270;
    for (let i = 0; i < floor.size; i++) floor.alpha[turned ? i * floor.size + 256 : 256 * floor.size + i] = 0;
    expect(drawingsIn([marker], box, projection, 1, floor)).toEqual([marker]);
    expect(drawingsIn([marker], far, projection, 1, floor)).toEqual([]);
  });

  it("keeps a drawing when only a middle or end part of its shape is in the box", () => {
    // A horizontal arrow along y = 500, from x = 100 to x = 600. Its upper arrowhead reaches above the shaft.
    const arrow: Drawing = { id: "arrow", kind: "Arrow", colour: "Red", size: "Medium", points: [point(100, 500), point(600, 500)] };
    // A pen stroke whose middle crosses the box, with every point it was drawn through outside it.
    const pen: Drawing = {
      id: "pen", kind: "Pen", colour: "Teal", size: "Medium", points: [point(100, 100), point(300, 300), point(500, 100)],
    };
    const headOnly = { x: 570, y: 470, width: 40, height: 25 };
    expect(ids(drawingsIn([arrow], headOnly, projection, 1))).toEqual(["arrow"]);
    // Above the arrowhead, nothing of the arrow is in the box.
    expect(ids(drawingsIn([arrow], { x: 570, y: 400, width: 40, height: 40 }, projection, 1))).toEqual([]);
    expect(ids(drawingsIn([pen], { x: 190, y: 190, width: 20, height: 20 }, projection, 1))).toEqual(["pen"]);
    // Inside the pen's bends, away from its line, it is not in the box.
    expect(ids(drawingsIn([pen], { x: 280, y: 100, width: 40, height: 40 }, projection, 1))).toEqual([]);
  });
});

// What was taken, for a part that can be.
const take = (...args: Parameters<typeof snapshotOf>) => {
  const result = snapshotOf(...args);
  if ("why" in result) throw new Error(result.why);
  return result;
};

describe("titles", () => {
  const heatmap = { team_id: "a", player_id: null, side: "attacker" as const, part: null, kind: "positions" as const, rounds: null, other_games: [] };
  const utility = {
    side: "attacker" as const, part: null, team_id: "b", player_id: "cy", agent: "Omen", ability_id: "dark-cover", place: null,
  };
  const now: ReviewNow = {
    heatmap,
    utility: { choice: utility, words: "Cy's Dark Cover on attack", choiceWords: "Cy's abilities on attack" },
    moment: { round_number: 7, seconds: 32.6 },
    map: { mapName: "Ascent", viewFrom: "attacker", unit: 1, floor: null, drawings: [], shows: { kind: "replay_map", round_number: 7, seconds: 32.6 } },
  };

  it("names a box by the place in it, with the round and the moment", () => {
    const taken = take({ part: "map", box: { x: 0, y: 0, width: 1024, height: 1024 } }, now);
    expect(taken.title).toMatch(/^Map - [A-Z].*, round 7$/);
    expect(take({ part: "map" }, now).title).toBe("Map - Whole map, round 7");
  });

  it("says what a heat map shows in a coach's words, with no count", () => {
    expect(heatWords(heatmap, "North")).toBe("where North were on attack");
    expect(heatWords({ ...heatmap, player_id: "ana", kind: "kills", side: "defender" }, "Ana")).toBe("Ana's kills on defense");
    expect(snapshotOf({ part: "heat_player", playerId: "ana", name: "Ana" }, now)).toEqual({
      title: "Heatmap - Ana, positions on attack",
      view: { kind: "heat_player", heatmap: { ...heatmap, player_id: "ana" }, moment: { round_number: 7, seconds: 32.6 } },
    });
  });

  it("names a duel and a team's buy", () => {
    expect(take({ part: "duel", row: "ana", col: "cy", name: "Ana vs Cy" }, now).title).toBe("Duels - Ana vs Cy");
    expect(take({ part: "economy_team", teamId: "b", round: 4, name: "South" }, now).title)
      .toBe("Economy - South bought, round 4");
  });

  it("says what a heat map was counted for: the part, the picked rounds and the games added, which are the coach's", () => {
    expect(heatWords({ ...heatmap, part: "before_plant", rounds: [3, 5] }, "North"))
      .toBe("where North were on attack before the plant, rounds 3 and 5");
    expect(heatWords({ ...heatmap, kind: "kills", rounds: [3] }, "North")).toBe("North's kills on attack, round 3");
    expect(heatWords({ ...heatmap, other_games: ["g2", "g3"] }, "North")).toBe("where North were on attack, this game and 2 more");
    expect(take({ part: "heat_player", playerId: "ana", name: "Ana" }, { ...now, heatmap: { ...heatmap, rounds: [3] } }).title)
      .toBe("Heatmap - Ana, positions on attack, round 3");
  });

  it("names each panel taken whole in the screen's words, with where it came from and no count", () => {
    const moment = { round_number: 7, seconds: 32.6 };
    expect(take({ part: "utility_choice" }, now)).toEqual({
      title: "Utility - Cy's abilities on attack", view: { kind: "utility_choice", utility, moment },
    });
    expect(take({ part: "utility_places" }, now)).toEqual({
      title: "Utility - Cy's Dark Cover on attack, by place", view: { kind: "utility_places", utility, moment },
    });
    expect(take({ part: "duels_table", name: "North vs South" }, now)).toEqual({
      title: "Duels - North vs South, all players", view: { kind: "duels_table", moment },
    });
    expect(take({ part: "economy_chart", name: "North and South" }, now)).toEqual({
      title: "Economy - North and South loadouts by round", view: { kind: "economy_chart", moment },
    });
    expect(take({ part: "economy_player", teamId: "b", playerId: "cy", round: 7, name: "Cy" }, now)).toEqual({
      title: "Economy - Cy's loadout, round 7",
      view: { kind: "economy_player", team_id: "b", player_id: "cy", round_number: 7, moment },
    });
    // A row of another round than the round bar's keeps no moment, as a team's buy does.
    expect(take({ part: "economy_player", teamId: "b", playerId: "cy", round: 4, name: "Cy" }, now).view)
      .toMatchObject({ round_number: 4, moment: null });
    expect(take({ part: "heat_players", name: "North" }, now)).toEqual({
      title: "Heatmap - each North player, positions on attack", view: { kind: "heat_players", heatmap, moment },
    });
    expect(take({ part: "heat_notes", name: "North" }, { ...now, heatmap: { ...heatmap, rounds: [3] } })).toEqual({
      title: "Heatmap - key and notes, where North were on attack, round 3",
      view: { kind: "heat_notes", heatmap: { ...heatmap, rounds: [3] }, moment },
    });
    expect(take({ part: "round_team", teamId: "a", name: "North" }, now)).toEqual({
      title: "Replay - North, round 7", view: { kind: "round_team", team_id: "a", round_number: 7, seconds: 32.6 },
    });
    expect(snapshotOf({ part: "round_team", teamId: "a", name: "North" }, { ...now, moment: null }))
      .toEqual({ why: "No round of this game is on record, so the round has nothing to show in a snapshot." });
  });

  it("says why the map can't be taken: no picture of the map, no map name, or no round to show", () => {
    expect(snapshotOf({ part: "map" }, { ...now, map: { ...now.map!, mapName: "Nowhere" } }))
      .toEqual({ why: "There is no picture of Nowhere, so the map can't go in a snapshot." });
    expect(snapshotOf({ part: "map" }, { ...now, map: { ...now.map!, mapName: null } }))
      .toEqual({ why: "This game's map was not recorded, so the map can't go in a snapshot." });
    expect(snapshotOf({ part: "map" }, { ...now, map: null }))
      .toEqual({ why: "No round of this game is on record, so the map has nothing to show in a snapshot." });
  });
});
