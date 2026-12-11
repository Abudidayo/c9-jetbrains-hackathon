import type { components } from "../../api/schema";
import {
  brightness, heatStyle, PEAK, placeNotRecorded, plural, spotOpacity, spotsOf, THIN_PEAK, thinPicture, unitWord, type HeatKind,
} from "./heatDrawing";
import type { DrawnSpot } from "./HeatSpots";
import type { HeatmapState } from "./useHeatmapState";

type HeatStats = components["schemas"]["HeatStats"];
type HeatTeam = components["schemas"]["HeatTeam"];
type HeatPlayer = components["schemas"]["HeatPlayer"];
type HeatLayer = components["schemas"]["HeatLayer"];
type Team = components["schemas"]["Team"];
type Project = (point: { x: number; y: number }) => { x: number; y: number };

export const sideWords = { attacker: "attack", defender: "defense" } as const;
export const partWords = { before_plant: "before the plant", after_plant: "after the plant" } as const;
export const kindNames: Record<HeatKind, string> = { positions: "Positions", kills: "Kills", deaths: "Deaths" };

export function playerName(player: Pick<HeatPlayer, "name">) {
  return player.name?.trim() || "Unknown player";
}

/**
 * What the map shows: the team or one of its players, the layer asked for, and the rounds that layer was counted over.
 * Each layer has its own rounds: a round with no barrier time counts for kills and deaths but not for positions.
 */
export interface Shown {
  team: HeatTeam | undefined;
  player: HeatPlayer | undefined;
  /** The team's name, or the player's. */
  who: string;
  layer: HeatLayer | null;
  /** The rounds the layer shown was counted over. */
  roundCount: number;
}

export function shownOf(data: HeatStats | null, state: Pick<HeatmapState, "teamId" | "playerId" | "kind">,
  teams: Team[]): Shown {
  const { teamId, playerId, kind } = state;
  const team = data?.teams.find((item) => item.team_id === teamId);
  const player = team?.players.find((item) => item.player_id === playerId);
  const teamName = teams.find((item) => item.id === teamId)?.name?.trim() || "This team";
  // A player picked but not in the answer has nothing to show: the team's numbers are never shown in their place.
  const subject = playerId === null ? team : player;
  return {
    team,
    player,
    who: player ? playerName(player) : teamName,
    layer: subject?.[kind] ?? null,
    roundCount: subject?.[kind]?.counted_over.round_count ?? 0,
  };
}

/** Names one drawn picture, so a change of filter, team, player or layer cross-fades. */
export function pictureKey(data: HeatStats | null, state: HeatmapState, extra = "") {
  return JSON.stringify([data?.game_ids, data?.filters, state.teamId, state.playerId, state.kind, extra]);
}

/** The spots of one layer, ready to draw. A thin picture is drawn fainter, so it does not look certain. */
export function drawnSpots(layer: HeatLayer | null, kind: HeatKind, cellSize: number, project: Project,
  cellSide: number, options: { thin: boolean; k?: number; radiusScale?: number }): { spots: DrawnSpot[]; k: number } {
  if (!layer?.cells.length) return { spots: [], k: 0 };
  const style = heatStyle[kind];
  const radius = style.radius * cellSide * (options.radiusScale ?? 1);
  const spots = spotsOf(layer.cells, cellSize, project);
  const k = options.k ?? brightness(spots, radius, style.gamma, options.thin ? THIN_PEAK : PEAK);
  return {
    k,
    spots: spots.map((spot) => ({ x: spot.x, y: spot.y, r: radius, o: spotOpacity(spot.count, style.gamma, k) })),
  };
}

/** Whether a layer is too thin to read much into, judged by the rounds that layer itself was counted over. */
export function isThin(layer: HeatLayer | null) {
  return Boolean(layer && thinPicture(layer.counted_over.round_count, layer.total, layer.unit));
}

/**
 * The small map of each player, all on one scale, so the same count is as bright on every small map: the faintest of
 * the players' own scales, which brings the brightest place of any small map to the peak. A thin player is marked
 * "Too few" by the screen (DECISIONS D-035), never drawn on a scale of its own, which would make its few moments look
 * as bright as another player's many.
 */
export function miniPictures(players: HeatPlayer[], kind: HeatKind, cellSize: number, project: Project, cellSide: number) {
  const options = { thin: false, radiusScale: 1.2 };
  const own = players.map((player) => drawnSpots(player[kind], kind, cellSize, project, cellSide, options).k)
    .filter((k) => k > 0);
  const k = Math.min(...own, Infinity);
  return players.map((player) => ({
    player,
    thin: isThin(player[kind]),
    spots: own.length ? drawnSpots(player[kind], kind, cellSize, project, cellSide, { ...options, k }).spots : [],
  }));
}

/**
 * What a player's small map can say about a layer. Counted, but none of it placed on the map: said so, never drawn as
 * an empty map with a 0. Nothing placed, but some could be in kills or deaths with no team or in rounds left out
 * (`unsure`): not a zero either.
 */
export function miniFacts(layer: HeatLayer | null | undefined, unsure: boolean) {
  const total = layer?.total;
  const missing = total === null || total === undefined;
  const placeless = total === 0 && (layer?.unplaced ?? 0) > 0;
  return { layer: layer ?? null, total: missing ? null : total, missing, placeless, unsure: total === 0 && !placeless && unsure };
}

/**
 * What a player's small map shows, with what it was counted over: "9 moments over 2 rounds". The numbers are the
 * service's, as it counted them.
 */
export function miniSummary({ player, kind, thin, stale, unsure }: {
  player: HeatPlayer; kind: HeatKind; thin: boolean; stale: boolean; unsure: boolean;
}, noTeamText: string | null) {
  const facts = miniFacts(player[kind], unsure);
  const { layer } = facts;
  const rounds = plural(layer?.counted_over.round_count ?? 0, "round");
  return stale ? "updating"
    : facts.missing ? "not recorded"
      : facts.placeless ? `${unitWord(layer!.unplaced!, layer!.unit)} over ${rounds}, ${placeNotRecorded(layer!.unplaced!)}`
        : facts.unsure ? `no ${layer!.unit} placed over ${rounds}. ${noTeamText ?? "Rounds left out may hold some"}`
          : `${unitWord(facts.total!, layer!.unit)} over ${rounds}${thin ? ", too few to read much into" : ""}`;
}
