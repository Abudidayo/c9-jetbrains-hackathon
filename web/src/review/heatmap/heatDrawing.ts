// How the Heatmap draws what the service counted. The service counts moments, kills and deaths in 400-unit squares
// of game coordinates. This module only places those squares on the map and decides how bright to draw them: it never
// counts. Every number the screen shows comes from the service.

import { calloutDisplayName } from "../../map/callouts";
import type { Callout, GamePoint, MapInfo } from "../../map/types";
import type { components } from "../../api/schema";

type HeatCell = components["schemas"]["HeatCell"];
type HeatExcludedRound = components["schemas"]["HeatExcludedRound"];
type HeatUnassigned = components["schemas"]["HeatUnassigned"];
export type HeatKind = components["schemas"]["HeatLayerKind"];
export type HeatUnit = components["schemas"]["HeatLayer"]["unit"];

type Project = (point: GamePoint) => { x: number; y: number };

/** A counted square, placed on the map in SVG units. */
export interface Spot {
  x: number;
  y: number;
  count: number;
}

/** The centre of each counted square, through the same projection Replay draws players with. */
export function spotsOf(cells: HeatCell[], cellSize: number, project: Project): Spot[] {
  return cells.map((cell) => ({
    ...project({ x: (cell.cell_x + 0.5) * cellSize, y: (cell.cell_y + 0.5) * cellSize }),
    count: cell.count,
  }));
}

/**
 * The counted square whose glow is under a point on the map: the one with the nearest centre, within the drawn radius
 * of its spot. A lookup of what the service counted, never a count of its own. Point and radius are in map units.
 */
export function heatAt(point: { x: number; y: number }, cells: HeatCell[], cellSize: number, project: Project,
  radius: number): HeatCell | null {
  let nearest: HeatCell | null = null;
  let distance = radius;
  for (const spot of spotsOf(cells, cellSize, project).map((spot, index) => ({ ...spot, cell: cells[index] }))) {
    const away = Math.hypot(point.x - spot.x, point.y - spot.y);
    if (away < distance) {
      nearest = spot.cell;
      distance = away;
    }
  }
  return nearest;
}

/**
 * How each layer is drawn. A spot's radius is a number of squares, so the heat keeps its look on every map. Positions
 * spread wider than kills and deaths, which are single events. `gamma` softens a big count, so one busy square does
 * not hide every other one.
 */
export const heatStyle: Record<HeatKind, { radius: number; gamma: number }> = {
  positions: { radius: 2, gamma: 0.6 },
  kills: { radius: 1.2, gamma: 0.75 },
  deaths: { radius: 1.2, gamma: 0.75 },
};

/**
 * Whose heat it is: the coach's team in teal, the other team in red (D-027), and bone when the team is not known.
 * Never yellow or orange, so heat never reads as anything but the team it counts.
 */
export type HeatTone = "coach" | "opponent" | "neutral";
export const heatTone = (colour: "coach" | "opponent" | undefined): HeatTone => colour ?? "neutral";

/**
 * Each tone's colours, from faint to busy: a deep shade, the team's own colour from the theme, then near white. The
 * filter needs numbers, so the team colours are written out here.
 */
const heatRamps: Record<HeatTone, readonly (readonly [number, number, number])[]> = {
  coach: [[18, 84, 74], [51, 210, 180], [196, 250, 236]],
  opponent: [[104, 34, 40], [244, 104, 108], [255, 204, 200]],
  neutral: [[78, 76, 72], [166, 161, 153], [250, 247, 240]],
};
/** How opaque the heat is from faint to busy, at the same six steps as the colour tables. */
export const HEAT_ALPHA = [0, 0.46, 0.66, 0.8, 0.89, 0.95] as const;
const STEPS = HEAT_ALPHA.map((_, index) => index / (HEAT_ALPHA.length - 1));

function rampAt(tone: HeatTone, share: number) {
  const ramp = heatRamps[tone];
  const low = share < 0.5 ? 0 : 1;
  const part = share < 0.5 ? share * 2 : (share - 0.5) * 2;
  return ramp[low].map((value, index) => Math.round(value + (ramp[low + 1][index] - value) * part));
}

/** The tables the heat's colour filter maps the added-up spots through, one per colour channel, 0 to 1. */
export function heatTables(tone: HeatTone) {
  const colours = STEPS.map((share) => rampAt(tone, share));
  const table = (channel: number) => colours.map((colour) => (colour[channel] / 255).toFixed(3)).join(" ");
  return { r: table(0), g: table(1), b: table(2), a: HEAT_ALPHA.join(" ") };
}

/** The legend's gradient, the same colours at the same steps. */
export function heatGradient(tone: HeatTone) {
  const stops = STEPS.map((share, index) => `rgb(${rampAt(tone, share).join(" ")} / ${HEAT_ALPHA[index]}) ${share * 100}%`);
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

/** The brightest spot reaches this level, or the thin level when the picture is built from too little. */
export const PEAK = 0.9;
export const THIN_PEAK = 0.55;
const MAX_SPOT = 0.95;

/** The spot's own fading, the same stops as its radial gradient: full at the centre, nothing at the edge. */
export function falloff(distance: number) {
  if (distance >= 1) return 0;
  if (distance < 0.4) return 1 - (0.45 * distance) / 0.4;
  if (distance < 0.75) return 0.55 - (0.4 * (distance - 0.4)) / 0.35;
  return 0.15 * (1 - (distance - 0.75) / 0.25);
}

export function spotOpacity(count: number, gamma: number, k: number) {
  return Math.min(MAX_SPOT, Math.round(count ** gamma * k * 1000) / 1000);
}

/** How opaque the drawn heat is at a point, with the spots laid over each other. */
export function compositeAt(point: { x: number; y: number }, spots: Spot[], opacities: number[], radius: number) {
  let clear = 1;
  spots.forEach((spot, index) => {
    const reach = falloff(Math.hypot(point.x - spot.x, point.y - spot.y) / radius);
    if (reach > 0) clear *= 1 - opacities[index] * reach;
  });
  return 1 - clear;
}

/**
 * The scale that brings the brightest place to `peak`. Checked at the 24 spots with the most heat around them, which
 * is where the brightest place is. A small picture is never scaled up past one.
 */
export function brightness(spots: Spot[], radius: number, gamma: number, peak: number) {
  if (!spots.length) return 0;
  const around = spots.map((spot) => spots.reduce(
    (sum, other) => sum + other.count ** gamma * falloff(Math.hypot(spot.x - other.x, spot.y - other.y) / radius), 0));
  const candidates = around.map((heat, index) => ({ heat, index }))
    .sort((a, b) => b.heat - a.heat).slice(0, 24).map(({ index }) => spots[index]);
  const highest = (k: number) => {
    const opacities = spots.map((spot) => Math.min(MAX_SPOT, spot.count ** gamma * k));
    return Math.max(...candidates.map((spot) => compositeAt(spot, spots, opacities, radius)));
  };
  if (highest(1) < peak) return 1;
  let low = 1e-4;
  let high = 1;
  for (let step = 0; step < 26; step++) {
    const middle = (low + high) / 2;
    if (highest(middle) < peak) low = middle;
    else high = middle;
  }
  return Math.round(high * 1e5) / 1e5;
}

/** Below these, a picture is thin: too few rounds, or too few moments, kills or deaths, to read much into. */
export const THIN = { rounds: 5, moments: 30, kills: 10, deaths: 10 } as const;

const singular: Record<HeatUnit, string> = { moments: "moment", kills: "kill", deaths: "death" };
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const unitWord = (count: number, unit: HeatUnit) => plural(count, singular[unit], unit);

/** "but its place was not recorded", for a count of which none could be placed on the map. */
export const placeNotRecorded = (count: number) =>
  count === 1 ? "but its place was not recorded" : "but their places were not recorded";

/** A plain sentence when the picture is built from too little, or null. Missing and empty layers say so elsewhere. */
export function thinPicture(roundCount: number, total: number | null, unit: HeatUnit): string | null {
  if (total === null || total === 0) return null;
  if (roundCount >= THIN.rounds && total >= THIN[unit]) return null;
  return `Built from ${plural(roundCount, "round")} and ${unitWord(total, unit)} - too few to read much into. `
    + `A clear picture needs at least ${THIN.rounds} rounds and ${THIN[unit]} ${unit}.`;
}

/** The busiest squares, busiest first, each named by the nearest place on the map when the map has named places. */
export function busiestPlaces(cells: HeatCell[], cellSize: number, callouts: readonly Callout[], count: number) {
  return [...cells].sort((a, b) => b.count - a.count).slice(0, count).map((cell) => {
    const centre = { x: (cell.cell_x + 0.5) * cellSize, y: (cell.cell_y + 0.5) * cellSize };
    let nearest: Callout | undefined;
    for (const callout of callouts) {
      if (!nearest || Math.hypot(callout.x - centre.x, callout.y - centre.y) < Math.hypot(nearest.x - centre.x, nearest.y - centre.y)) {
        nearest = callout;
      }
    }
    return { name: nearest ? calloutDisplayName(nearest) : null, count: cell.count };
  });
}

const reasons: Record<HeatExcludedRound["reason"], string> = {
  times_unusable: "some event times were missing or out of order",
  no_timeline: "no player records",
  no_player_records: "no player was recorded in it",
  no_barrier_time: "the barrier drop was not recorded",
  no_barrier_time_positions_only: "the barrier drop was not recorded",
  no_plant: "no plant",
  side_not_recorded: "side not recorded",
};

const listed = (numbers: number[]) =>
  numbers.length === 1 ? `round ${numbers[0]}` : `rounds ${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`;

/**
 * Which rounds the service left out of this picture, and why. A round left out for the other team only is not this
 * team's concern. A round without its barrier drop still counts its kills and deaths, so it is only mentioned for
 * positions. Across several games a round number alone does not say which game, so the note says so.
 */
export function leftOutNote(excluded: HeatExcludedRound[], teamId: string, kind: HeatKind, severalGames: boolean) {
  const byReason = new Map<string, HeatExcludedRound[]>();
  for (const round of excluded) {
    if (round.team_id !== null && round.team_id !== teamId) continue;
    if (round.reason === "no_barrier_time_positions_only" && kind !== "positions") continue;
    const reason = reasons[round.reason];
    byReason.set(reason, [...byReason.get(reason) ?? [], round]);
  }
  if (!byReason.size) return null;
  const parts = [...byReason].map(([reason, rounds]) =>
    `${listed([...new Set(rounds.map((round) => round.round_number))].sort((a, b) => a - b))} (${reason})`);
  return `Left out: ${parts.join(", ")}${severalGames ? ", in one or more of the games" : ""}.`;
}

/**
 * "1 death in round 3 has no recorded team", for the kills or deaths of the layer shown whose player had no recorded
 * team in the round, or null when there are none. The service counts them by kind; this only names them.
 */
export function noTeamNote(unassigned: HeatUnassigned[], kind: HeatKind, severalGames: boolean) {
  const found = unassigned.find((item) => item.kind === kind && item.count > 0);
  if (!found) return null;
  const rounds = [...new Set(found.rounds.games.flatMap((game) => game.round_numbers))].sort((a, b) => a - b);
  const where = rounds.length ? ` in ${listed(rounds)}${severalGames ? " of one or more of the games" : ""}` : "";
  const one = found.count === 1;
  return { text: `${unitWord(found.count, found.kind)}${where} ${one ? "has" : "have"} no recorded team`, one };
}

/**
 * Whether a round left out of this team's layer could have held some of it, so a zero over the counted rounds is not
 * the whole story. A round with no plant has no part after the plant, and a round with no player records has none of
 * this team's positions, and its kills and deaths are all in `unassigned`, so neither can. A round without its barrier
 * drop still counts its kills and deaths, so it can only hold positions.
 */
export function leftOutMayHold(excluded: HeatExcludedRound[], teamId: string, kind: HeatKind): boolean {
  return excluded.some((round) => {
    if (round.team_id !== null && round.team_id !== teamId) return false;
    switch (round.reason) {
      case "times_unusable":
      case "no_timeline":
      case "side_not_recorded":
        return true;
      case "no_barrier_time":
      case "no_barrier_time_positions_only":
        return kind === "positions";
      case "no_plant":
      case "no_player_records":
        return false;
    }
  });
}

/** The busiest places of a layer, in words, for when the heat can't be drawn and for a screen reader. */
export function busiestText(layer: components["schemas"]["HeatLayer"] | null, map: MapInfo | null, cellSize: number) {
  if (!layer) return "";
  const places = map ? busiestPlaces(layer.cells, cellSize, map.callouts, 3) : [];
  return places.map((place) => `${place.name ? `near ${place.name}` : "a square"}, ${unitWord(place.count, layer.unit)}`).join("; ");
}
