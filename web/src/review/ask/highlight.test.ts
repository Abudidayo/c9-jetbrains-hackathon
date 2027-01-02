import { expect, it } from "vitest";
import { calloutDisplayName } from "../../map/callouts";
import { getMapByName } from "../../map/catalog";
import type { ReviewNow } from "../snapshot/describe";
import { aboutEconomy, highlightedPlaces, highlightedSite, highlightOf, readHighlight, sameHighlight, spotBox, type Highlight } from "./highlight";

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

it("leaves out a saved highlight that is missing what its picture is drawn from", () => {
  const heatmap = { team_id: "a", player_id: null, side: "attacker", part: null, kind: "positions", rounds: null, other_games: [] };
  const utility = { side: null, part: null, team_id: "a", player_id: null, agent: null, ability_id: null, place: null };
  const pair = { row_player_id: "ana", col_player_id: "cy" };
  const base = { region: null, drawings: [], moment: null };
  const region = { x_min: 0, y_min: 0, x_max: 100, y_max: 100 };
  const read = (view: object) => readHighlight({ ...economy, view });
  const whole: object[] = [
    { ...base, kind: "replay_map", round_number: 4, seconds: 0 }, { ...base, kind: "utility_map", utility, region },
    { ...base, kind: "heat_map", heatmap }, { ...base, kind: "stats_map", stats: "duels", pair },
    { ...base, kind: "stats_map", stats: "economy", pair: null }, { kind: "heat_player", heatmap: { ...heatmap, rounds: [3] } },
    { kind: "heat_players", heatmap }, { kind: "heat_notes", heatmap }, { kind: "utility_choice", utility },
    { kind: "utility_places", utility }, { kind: "duel", ...pair }, { kind: "duels_table" }, { kind: "economy_chart" },
    { kind: "economy_player", team_id: "a", player_id: "ana", round_number: 4 },
    { kind: "round_team", team_id: "a", round_number: 4, seconds: 0 },
  ];
  for (const view of whole) expect(read(view)).toEqual({ ...economy, view });
  for (const view of [
    { kind: "heat_player" }, { kind: "heat_player", heatmap: { ...heatmap, other_games: undefined } },
    { ...base, kind: "heat_map", heatmap, drawings: undefined }, { ...base, kind: "heat_map", heatmap, region: {} },
    { kind: "heat_players", heatmap: { ...heatmap, player_id: 7 } }, { kind: "heat_notes", heatmap: { ...heatmap, rounds: ["3"] } },
    { ...base, kind: "stats_map", stats: "duels", pair: { ...pair, col_player_id: 7 } },
    { kind: "utility_choice", utility: { ...utility, ability_id: 42 } }, { ...base, kind: "utility_map", utility: { ...utility, agent: 42 } },
    { kind: "utility_choice", utility: null }, { kind: "duel", row_player_id: "ana" },
    { kind: "economy_team", team_id: "a" }, { ...base, kind: "replay_map", round_number: 4 }, { kind: "toString" },
  ]) expect(read(view)).toBeNull();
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

it("knows the site an area is at, and none for Mid, a spawn, the whole map or a block beside it", () => {
  const around = (mapName: string, place: string): Highlight => {
    const { x, y } = getMapByName(mapName)!.callouts.find(callout => calloutDisplayName(callout) === place)!;
    const region = { x_min: x - 1000, y_min: y - 1000, x_max: x + 1000, y_max: y + 1000 };
    return { name: place, context: "Replay", view: { kind: "replay_map", round_number: 4, seconds: 0, region, drawings: [] } as Highlight["view"] };
  };
  expect(highlightedSite("Haven", around("Haven", "C Site"))).toBe("C");
  expect(highlightedSite("Haven", around("Haven", "A Long"))).toBe("A");
  expect(highlightedSite("Ascent", around("Ascent", "B Main"))).toBe("B");
  expect(highlightedSite("Ascent", around("Ascent", "Mid Top"))).toBeNull();
  expect(highlightedSite("Ascent", around("Ascent", "Defender Side Spawn"))).toBeNull();
  expect(highlightedSite("Ascent", economy)).toBeNull();
  expect(highlightedSite("Ascent", null)).toBeNull();
});
