import type { components } from "../../api/schema";
import { playerName } from "../../map/playerDisplay";
import { buildDuelsGrid } from "./duelsGrid";
import type { StatsState } from "./useStatsState";

type Game = components["schemas"]["Game"];
type Round = components["schemas"]["Round"];

/** What the Stats map is drawn from: the Stats view, the cells pointed at and open, and the fights counted. */
export type StatsMapState = Pick<StatsState, "view" | "openPair" | "pointedPair"> & { duels: Pick<StatsState["duels"], "data"> };

/**
 * The Duels cell the map shows the fights of: the one pointed at, or else the open one, with its players' names as
 * "Ana vs Cy". Undefined while no cell is pointed at or open, or its players are not in the fights.
 */
export function shownPair(state: StatsMapState, game: Game, rounds: Round[] | null | undefined, coachTeamId?: string,
  opponentTeamId?: string) {
  const pair = state.pointedPair ?? state.openPair;
  const data = state.duels.data;
  if (!pair || !data || !coachTeamId || !opponentTeamId) return undefined;
  const grid = buildDuelsGrid(data, rounds, game.id, coachTeamId, opponentTeamId);
  const row = grid.rows.find((player) => player.id === pair.row);
  const col = grid.cols.find((player) => player.id === pair.col);
  if (!row || !col) return undefined;
  return { pair, grid, row, col, names: `${playerName(row.name)} vs ${playerName(col.name)}` };
}
