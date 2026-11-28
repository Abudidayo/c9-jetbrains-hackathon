import type { BoardDoc, Token } from "@/contract/board-doc";
import type { MatchTimeline } from "@/contract/match-timeline";
import { getMapById, getMapByName, type MapInfo } from "@/maps";
import { getBoardPersistence } from "@/board/persistence/persistence";
import { getRoundIndex, playerStateAt, sideOfTeam } from "@/playback/engine";
import { useAppStore } from "@/store";
import { withoutAutoPin } from "./boardEffects";
import { useNotesStore } from "./notesStore";
import { formatMomentTime } from "./pin";
import { exactTimeMs, matchRefOf } from "./visibility";

/*
 * Copy this moment to the board.
 *
 * THE DATA RULE. A board holds annotations only and never copies match data (docs/API_CONTRACT.md). This action does
 * not break that: it reads the match at ONE instant, at the user's explicit request, and places plain agent tokens at
 * those ten (at most) positions. The result is a set of ordinary, unpinned annotations the person can move, delete and
 * export, exactly as if they had dragged the tokens there by hand. It never copies a track, an event, a time series,
 * a name of a player (the token carries the agent only) or any other instant, and the tokens keep no link to the match
 * except the board's `match_ref` (the match's id). Do not extend it to more than a single instant.
 */

const UNKNOWN_AGENT = "Unknown agent";

export type SkipReason = "unknown" | "dead" | "not_tracked";

export interface MomentPlan {
  roundNumber: number;
  tMs: number;
  tokens: Token[];
  /** Players left out, by why: their position is not known, they are dead, or the round has no track for them. */
  skipped: Record<SkipReason, number>;
}

const SKIP_WORDS: Record<SkipReason, string> = {
  unknown: "position unknown",
  dead: "dead",
  not_tracked: "not tracked",
};

const newTokenId = () => crypto.randomUUID();

/**
 * The agent tokens one instant of one round would give: one per player whose position is known (`alive` in the
 * engine), on the side that player's team plays in that round, at the game position. Pure; nothing is stored.
 */
export function planMomentCopy(match: MatchTimeline, roundIndex: number, tMs: number): MomentPlan | null {
  const index = getRoundIndex(match, roundIndex);
  if (!index) return null;
  const tokens: Token[] = [];
  const skipped: Record<SkipReason, number> = { unknown: 0, dead: 0, not_tracked: 0 };
  for (const player of match.players) {
    const state = playerStateAt(index, player.id, tMs);
    if (state.status !== "alive" || !state.position) {
      skipped[state.status === "alive" ? "unknown" : state.status] += 1;
      continue;
    }
    tokens.push({
      kind: "token",
      id: newTokenId(),
      token_type: "agent",
      agent: { id: player.agent?.id ?? null, name: player.agent?.name ?? UNKNOWN_AGENT },
      ability: null,
      side: sideOfTeam(index.round, player.team_id) === "attacker" ? "attack" : "defense",
      x: state.position.x,
      y: state.position.y,
      rotation_deg: 0,
      pin: null,
    });
  }
  return { roundNumber: index.round.number, tMs, tokens, skipped };
}

/** "Copied 9 player positions from round 2, 0:27 (1 skipped: position unknown)." */
export function describeCopy(plan: MomentPlan): string {
  const where = `round ${plan.roundNumber}, ${formatMomentTime(plan.tMs)}`;
  const skippedTotal = plan.skipped.unknown + plan.skipped.dead + plan.skipped.not_tracked;
  const reasons = (Object.keys(plan.skipped) as SkipReason[])
    .filter((reason) => plan.skipped[reason] > 0)
    .map((reason) => `${plan.skipped[reason]} ${SKIP_WORDS[reason]}`)
    .join(", ");
  const skippedText = skippedTotal > 0 ? ` (${skippedTotal} skipped: ${reasons})` : "";
  if (plan.tokens.length === 0)
    return `No player position is known at ${where}, so nothing was copied${skippedText}.`;
  const count = plan.tokens.length;
  return `Copied ${count} player ${count === 1 ? "position" : "positions"} from ${where}${skippedText}.`;
}

/** The catalog map a match was played on, or undefined when the app does not know it. */
export function mapOfMatch(match: MatchTimeline): MapInfo | undefined {
  const { id, name } = match.match.map;
  return (id ? getMapById(id) : undefined) ?? getMapByName(name);
}

/** Whether a board is on the map a match was played on (by id when both have one, else by name). */
export function boardIsOnMatchMap(board: BoardDoc, match: MatchTimeline): boolean {
  const ours = board.map;
  const theirs = match.match.map;
  if (ours.id !== null && theirs.id !== null) return ours.id === theirs.id;
  return ours.name.trim().toLowerCase() === theirs.name.trim().toLowerCase();
}

export type CopyTarget = "here" | "new";

/** What the copy button may do right now, and why not when it may not. */
export type CopyAvailability =
  | { ok: true; needsChoice: boolean; canCopyHere: boolean; hereReason: string | null }
  | { ok: false; reason: string };

export function copyAvailability(state: ReturnType<typeof useAppStore.getState>): CopyAvailability {
  const { board, match } = state;
  if (!board || !match) return { ok: false, reason: "Load a match to copy a moment of it to the board." };
  if (!match.rounds[state.roundIndex]) return { ok: false, reason: "The loaded match has no rounds." };
  if (!mapOfMatch(match)) {
    return {
      ok: false,
      reason: `The map of this match (${match.match.map.name}) is not in the app's map list.`,
    };
  }
  const canCopyHere = boardIsOnMatchMap(board, match);
  return {
    ok: true,
    // An empty board on the right map needs no question: the copy goes onto it.
    needsChoice: board.items.length > 0 || !canCopyHere,
    canCopyHere,
    hereReason: canCopyHere
      ? null
      : `This board is on ${board.map.name} and the match was played on ${match.match.map.name}.`,
  };
}

/**
 * Copies the players of the round and time on screen to the board as agent tokens (one undo step, selected afterwards)
 * and reports what happened. `"new"` first saves the current board and opens a new one on the match's map, so nothing
 * of the current board is touched. Returns the report, or null when it could not run.
 */
export function copyMomentToBoard(target: CopyTarget): string | null {
  const state = useAppStore.getState();
  const available = copyAvailability(state);
  if (!available.ok || !state.board || !state.match) return null;
  if (target === "here" && !available.canCopyHere) return null;

  const tMs = Math.min(
    Math.max(exactTimeMs(state), 0),
    getRoundIndex(state.match, state.roundIndex)?.endMs ?? 0,
  );
  const plan = planMomentCopy(state.match, state.roundIndex, tMs);
  if (!plan) return null;
  const report = describeCopy(plan);
  if (plan.tokens.length === 0) {
    useNotesStore.getState().setCopyReport(report);
    return report;
  }

  withoutAutoPin(() => {
    if (target === "new") {
      // Saves the board that is open, then replaces it by an empty one on the same map and side.
      getBoardPersistence().newBoard();
      const map = mapOfMatch(state.match!)!;
      const fresh = useAppStore.getState();
      if (fresh.board && !boardIsOnMatchMap(fresh.board, state.match!)) fresh.setBoardMap(map);
      useAppStore.setState((s) =>
        s.board
          ? { board: { ...s.board, name: `Round ${plan.roundNumber} - ${formatMomentTime(plan.tMs)}` } }
          : s,
      );
    }
    const current = useAppStore.getState();
    if (current.board?.match_ref === null) current.setBoardMatchRef(matchRefOf(state.match!));
    current.addBoardItems(plan.tokens);
    current.setSelectedItems(plan.tokens.map((token) => token.id));
  });
  useNotesStore.getState().setCopyReport(report);
  return report;
}
