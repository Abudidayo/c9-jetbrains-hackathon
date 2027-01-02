import type { components } from "../../api/schema";
import { roundDuration } from "../roundClock";

type DuelStats = components["schemas"]["DuelStats"];
type DuelPair = components["schemas"]["DuelPair"];
type DuelPlayer = components["schemas"]["DuelPlayer"];

export interface Contender {
  id: string;
  name: string | null;
  agent: string | null;
  missingName?: string;
}

export interface Fight {
  roundNumber: number;
  /** Seconds from the start of the round to the kill, or null when the round start is not recorded. */
  seconds: number | null;
  /** When the kill happened, as the service recorded it. */
  at: string;
  killerId: string;
  victimId: string;
}

export type Cell =
  | { kind: "fights"; rowWins: number; colWins: number; roundsCounted: number; fights: Fight[] }
  | { kind: "missing"; reason: "never_met" | "no_evidence"; roundsCounted: number };

export interface DuelsGrid {
  rows: Contender[];
  cols: Contender[];
  /** Players recorded on both teams. They cannot be placed on a side, so their fights are not shown. */
  onBothTeams: Contender[];
  roundsCounted: number;
  excludedRounds: DuelStats["excluded_rounds"];
  /** The round of each kill that was left out, so a note can say which rounds they come from. */
  excludedKillRounds: number[];
  cell: (row: Contender, col: Contender) => Cell;
}

/**
 * A chosen pair's two players in this grid, or undefined when either is not in it. A pair saved while the other team
 * was the coach's is the other way round now.
 */
export function pairIn(grid: DuelsGrid, pair: { row: string; col: string } | undefined) {
  if (!pair) return undefined;
  const find = (rowId: string, colId: string) => {
    const row = grid.rows.find((player) => player.id === rowId);
    const col = grid.cols.find((player) => player.id === colId);
    return row && col && { row, col };
  };
  return find(pair.row, pair.col) ?? find(pair.col, pair.row);
}

// A fight is shown 3 seconds early so the coach sees the lead-up, not only the kill.
export const watchLeadSeconds = 3;

/**
 * Where the Replay opens for a fight. A fight without a recorded round start opens at the start of its round.
 * Rounded to the millisecond, so the Replay clock never shows float noise such as 0:02.0999999999999996.
 */
export function watchSeconds(fight: Fight) {
  if (fight.seconds === null) return 0;
  return Math.max(0, Math.round((fight.seconds - watchLeadSeconds) * 1000) / 1000);
}

const contender = (player: DuelPlayer): Contender => ({
  id: player.player_id,
  name: player.name,
  agent: player.agent,
  missingName: player.missing.name,
});

function sides(stats: DuelStats, gameId: string, teamId: string, otherTeamId: string) {
  const players = (id: string) => stats.rosters
    .filter((roster) => roster.game_id === gameId && roster.team_id === id)
    .flatMap((roster) => roster.players);
  const ours = players(teamId);
  const theirs = new Set(players(otherTeamId).map((player) => player.player_id));
  const seen = new Set<string>();
  const placed: Contender[] = [];
  const onBothTeams: Contender[] = [];
  for (const player of ours) {
    if (seen.has(player.player_id)) continue;
    seen.add(player.player_id);
    (theirs.has(player.player_id) ? onBothTeams : placed).push(contender(player));
  }
  return { placed, onBothTeams };
}

const pairKey = (a: string, b: string) => [a, b].sort().join("\u0000");

function roundsIn(pair: DuelPair, gameId: string) {
  // zero-ok: the pair was counted over no round of a game its answer does not list. The grid never writes this 0:
  // a cell over no rounds says no rounds were counted.
  return pair.counted_over.games.find((game) => game.game_id === gameId)?.round_numbers.length ?? 0;
}

export function buildDuelsGrid(
  stats: DuelStats,
  rounds: components["schemas"]["Round"][] | null | undefined,
  gameId: string,
  coachTeamId: string,
  opponentTeamId: string,
): DuelsGrid {
  const pairs = new Map(stats.pairs.map((pair) => [pairKey(...pair.player_ids), pair]));
  const roundStart = new Map(rounds?.map((round) => [round.number, round.started_at]));
  const coach = sides(stats, gameId, coachTeamId, opponentTeamId);
  const opponent = sides(stats, gameId, opponentTeamId, coachTeamId);
  return {
    rows: coach.placed,
    cols: opponent.placed,
    // Both sides see the same players, so one list is enough.
    onBothTeams: coach.onBothTeams,
    // zero-ok: the duels were counted over no round of a game their answer does not list, and the grid then says
    // "No rounds counted", never 0.
    roundsCounted: stats.counted_over.games.find((game) => game.game_id === gameId)?.round_numbers.length ?? 0,
    excludedRounds: stats.excluded_rounds.filter((round) => round.game_id === gameId),
    excludedKillRounds: stats.excluded_kills.filter((kill) => kill.game_id === gameId).map((kill) => kill.round_number),
    cell(row, col) {
      const pair = pairs.get(pairKey(row.id, col.id));
      if (!pair) return { kind: "missing", reason: "no_evidence", roundsCounted: 0 };
      const roundsCounted = roundsIn(pair, gameId);
      const wins = pair.wins_by_player;
      if (pair.fight_count === null || !wins) {
        return { kind: "missing", reason: pair.missing.fight_count ?? "no_evidence", roundsCounted };
      }
      // A player missing from the counts is missing data, never a zero.
      const rowWins = wins[row.id];
      const colWins = wins[col.id];
      if (rowWins === undefined || colWins === undefined) return { kind: "missing", reason: "no_evidence", roundsCounted };
      return {
        kind: "fights",
        rowWins,
        colWins,
        roundsCounted,
        fights: pair.fights
          .filter((fight) => fight.game_id === gameId)
          .map((fight) => ({
            roundNumber: fight.round_number,
            seconds: roundDuration(roundStart.get(fight.round_number), fight.at),
            at: fight.at,
            killerId: fight.killer_id,
            victimId: fight.victim_id,
          })),
      };
    },
  };
}
