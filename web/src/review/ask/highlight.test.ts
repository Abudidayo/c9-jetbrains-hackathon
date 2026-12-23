import { expect, it } from "vitest";
import type { ReviewNow } from "../snapshot/describe";
import { aboutEconomy, highlightedPlaces, highlightOf, readHighlight, sameHighlight, spotBox, type Highlight } from "./highlight";

// An invented highlight of a team's loadouts in round 4.
const economy: Highlight = {
  name: "Economy: North bought, round 4",
  context: "Stats: Economy, round 4",
  view: { kind: "economy_team", team_id: "a", round_number: 4 } as Highlight["view"],
};

it("highlights the board's spot around a click, kept on the map", () => {
  expect(spotBox({ x: 500, y: 400 })).toEqual({ x: 410, y: 310, width: 180, height: 180 });
  expect(spotBox({ x: 20, y: 1010 })).toEqual({ x: 0, y: 920, width: 110, height: 104 });
});

it("reads back only a highlight this version can show", () => {
  expect(readHighlight(economy)).toEqual(economy);
  expect(readHighlight(undefined)).toBeNull();
  expect(readHighlight("B Main")).toBeNull();
  expect(readHighlight({ ...economy, name: " " })).toBeNull();
  expect(readHighlight({ ...economy, name: "x".repeat(201) })).toBeNull();
  expect(readHighlight({ ...economy, context: 4 })).toBeNull();
  expect(readHighlight({ ...economy, view: null })).toBeNull();
  expect(readHighlight({ ...economy, view: { kind: "a_view_from_a_later_version" } })).toBeNull();
});

it("tells one highlight from another and knows an Economy one", () => {
  expect(sameHighlight(economy, { ...economy })).toBe(true);
  expect(sameHighlight(economy, { ...economy, context: "Stats: Economy, round 5" })).toBe(false);
  expect(sameHighlight(economy, null)).toBe(false);
  expect(sameHighlight(null, null)).toBe(true);
  expect(aboutEconomy(economy)).toBe(true);
  expect(aboutEconomy({ ...economy, view: { kind: "duels_table" } as Highlight["view"] })).toBe(false);
  expect(aboutEconomy(null)).toBe(false);
});

it("says why a part can't be highlighted in the pencil's words", () => {
  const now = { map: null, moment: null } as unknown as ReviewNow;
  expect(highlightOf({ part: "map" }, now, "", "Replay")).toEqual({
    why: "No round of this game is on record, so the map has nothing to highlight.",
  });
});

it("names the places inside the highlighted area, the nearest its middle first, as the match service does", () => {
  const map = (region: object | null): Highlight =>
    ({ name: "B Site", context: "Replay", view: { kind: "replay_map", round_number: 4, seconds: 0, region, drawings: [] } as Highlight["view"] });
  const area = { x_min: -4144, y_min: -9348, x_max: -544, y_max: -5748 };
  expect(highlightedPlaces("Ascent", map(area))).toEqual(["B Site", "B Main"]);
  expect(highlightedPlaces("Ascent", map({ x_min: 0, y_min: 0, x_max: 100, y_max: 100 }))).toEqual(["Attacker Side Spawn"]);
  // The whole map, a block beside it and a map without named places are about no place.
  expect(highlightedPlaces("Ascent", map(null))).toEqual([]);
  expect(highlightedPlaces("Ascent", economy)).toEqual([]);
  expect(highlightedPlaces(null, map(area))).toEqual([]);
});
