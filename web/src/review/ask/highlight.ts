import type { BoardBox } from "../../map";
import { calloutDisplayName } from "../../map/callouts";
import { getMapByName } from "../../map/catalog";
import { MAP_SIZE } from "../../map/projection";
import { mapPlace, snapshotOf, type NotTaken, type ReviewNow } from "../snapshot/describe";
import { isMapView, type PartTarget, type SnapshotView } from "../snapshot/snapshotView";

/**
 * What the coach highlighted with little homie's pencil: an area of the map or a block beside it. It goes with each
 * question asked about it, as a description of the view, the way a snapshot keeps one (D-037): where it came from, in
 * the screen's words, and never a picture or a number counted from the match. The Ask panel draws it again from the
 * match data, as the evaluation draws a snapshot.
 */
export interface Highlight {
  /** The place or the block, as the screen names it: "B Main", or "Economy: Cloud9 bought, round 4". */
  name: string;
  /** What the review showed when it was highlighted: "Replay: round 4, 0:32". */
  context: string;
  view: SnapshotView;
}

// The board's spot: a click on the map highlights the area around it, 180 of the board's 1024 units across.
const SPOT = (MAP_SIZE * 180) / 1024;

const clamp = (value: number) => Math.max(0, Math.min(value, MAP_SIZE));

/** The area a click on the map highlights, as on the board: a square around the spot, kept on the map. */
export function spotBox({ x, y }: { x: number; y: number }): BoardBox {
  const left = clamp(x - SPOT / 2);
  const top = clamp(y - SPOT / 2);
  return { x: left, y: top, width: clamp(x + SPOT / 2) - left, height: clamp(y + SPOT / 2) - top };
}

/**
 * The highlight of what the coach picked, or why it can't be highlighted. A block is named by its own label, the
 * map by the place the box covers. `context` is what the review shows now.
 */
export function highlightOf(target: PartTarget, now: ReviewNow, label: string, context: string): Highlight | NotTaken {
  const taken = snapshotOf(target, now);
  if ("why" in taken) {
    // The same reasons as the camera's, said about a highlight.
    return { why: taken.why.replace(/ has nothing to show in a snapshot\./, " has nothing to highlight.")
      .replace(/ can't go in a snapshot\./, " can't be highlighted.") };
  }
  const name = target.part === "map" && now.map ? mapPlace(now.map, target.box) : label;
  return { name: name || "Part of the review", context, view: taken.view };
}

type Fields = Record<string, unknown>;
const fields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown) => typeof value === "string";
const isNumber = (value: unknown) => typeof value === "number";
const textOrNone = (from: Fields, names: string[]) => names.every((name) => from[name] === null || isText(from[name]));
const heat = ({ heatmap }: Fields) => fields(heatmap) && isText(heatmap.kind) && isText(heatmap.side)
  && textOrNone(heatmap, ["team_id", "player_id", "part"])
  && Array.isArray(heatmap.other_games) && heatmap.other_games.every(isText)
  && (heatmap.rounds === null || Array.isArray(heatmap.rounds) && heatmap.rounds.every(isNumber));
const utility = ({ utility: choice }: Fields) => fields(choice)
  && textOrNone(choice, ["side", "part", "team_id", "player_id", "agent", "ability_id", "place"]);
const pair = (value: unknown) => fields(value) && isText(value.row_player_id) && isText(value.col_player_id);
const ofRound = (view: Fields) => isNumber(view.round_number) && isText(view.team_id);
const always = () => true;
const box = ({ region }: Fields) => region === null || fields(region) && ["x_min", "x_max", "y_min", "y_max"].every((side) => isNumber(region[side]));
const map = (shows: (view: Fields) => boolean) => (view: Fields) => Array.isArray(view.drawings) && box(view) && shows(view);

// What each kind of view needs before it can be drawn again.
const drawable: Record<SnapshotView["kind"], (view: Fields) => boolean> = {
  replay_map: map((view) => isNumber(view.round_number) && isNumber(view.seconds)),
  utility_map: map(utility), utility_choice: utility, utility_places: utility,
  heat_map: map(heat), heat_player: heat, heat_players: heat, heat_notes: heat,
  stats_map: map((view) => view.stats === "economy" || view.stats === "duels" && (view.pair === null || pair(view.pair))),
  duel: pair,
  economy_team: ofRound, economy_player: (view) => ofRound(view) && isText(view.player_id),
  round_team: (view) => ofRound(view) && isNumber(view.seconds),
  duels_table: always, economy_chart: always,
};

const words = (value: unknown, limit: number): value is string =>
  typeof value === "string" && Boolean(value.trim()) && value.length <= limit;

/**
 * A highlight saved with a question, as far as this version can show it. One it can't read is left out of the panel
 * and kept as it was in the saved list.
 */
export function readHighlight(value: unknown): Highlight | null {
  if (!fields(value)) return null;
  const { name, context, view } = value;
  if (!words(name, 200) || !words(context, 300) || !fields(view)) return null;
  const kind = view.kind as SnapshotView["kind"];
  if (!Object.hasOwn(drawable, kind) || !drawable[kind](view)) return null;
  return { name, context, view: view as unknown as SnapshotView };
}

export const sameHighlight = (a: Highlight | null, b: Highlight | null) =>
  a === b || (a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b));

/** Whether the highlight is of the map, drawn as a box on it, or of a block beside it. */
export const onMap = (highlight: Highlight) => isMapView(highlight.view);

/**
 * The named places inside the highlighted area of the map, the one nearest its middle first, by the names the match
 * service knows them by. A block beside the map, or the whole map, is about no place in particular.
 */
export function highlightedPlaces(mapName: string | null, { view }: Highlight): string[] {
  const region = isMapView(view) ? view.region : null;
  if (!region) return [];
  const middle = { x: (region.x_min + region.x_max) / 2, y: (region.y_min + region.y_max) / 2 };
  const away = ({ x, y }: { x: number; y: number }) => Math.hypot(x - middle.x, y - middle.y);
  return (getMapByName(mapName)?.callouts ?? [])
    .filter(({ x, y }) => x >= region.x_min && x <= region.x_max && y >= region.y_min && y <= region.y_max)
    .sort((a, b) => away(a) - away(b))
    .map(calloutDisplayName);
}

/** The site the highlighted area is at ("C" for C Site, C Main or C Lobby), by the place nearest its middle. */
export function highlightedSite(mapName: string | null, highlight: Highlight | null): string | null {
  const [nearest] = highlight ? highlightedPlaces(mapName, highlight) : [];
  return nearest?.match(/^([A-C]) /)?.[1] ?? null;
}

/** A highlight of the Economy view, so the questions offered are the Economy ones. */
export function aboutEconomy(highlight: Highlight | null) {
  const view = highlight?.view;
  return Boolean(view && (view.kind === "economy_team" || view.kind === "economy_player" || view.kind === "economy_chart"
    || (view.kind === "stats_map" && view.stats === "economy")));
}
