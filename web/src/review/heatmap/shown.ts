import type { components } from "../../api/schema";
import { brightness, heatStyle, PEAK, spotOpacity, spotsOf, THIN_PEAK, thinPicture, type HeatKind } from "./heatDrawing";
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
 * The small map of each player. The players are drawn on one scale so they can be compared: the faintest of their own
 * scales, so the busiest player is not dimmed to match the others. A thin player is left out of that choice, so one
 * player with too little to show does not dim everyone, and is drawn at its own fainter scale when that is lower.
 */
export function miniPictures(players: HeatPlayer[], kind: HeatKind, cellSize: number, project: Project, cellSide: number) {
  const own = players.map((player) => {
    const options = { thin: isThin(player[kind]), radiusScale: 1.2 };
    return { player, options, k: drawnSpots(player[kind], kind, cellSize, project, cellSide, options).k };
  });
  const scales = (thin: boolean) => own.filter((item) => item.options.thin === thin && item.k > 0).map((item) => item.k);
  const full = scales(false);
  const shared = full.length ? Math.min(...full) : Math.min(...scales(true), Infinity);
  return own.map(({ player, options, k }) => ({
    player,
    thin: options.thin,
    spots: drawnSpots(player[kind], kind, cellSize, project, cellSide,
      { ...options, k: options.thin ? Math.min(k, shared) : shared }).spots,
  }));
}
