import type { BoardDoc } from "@/contract/board-doc";
import type { MatchTimeline } from "@/contract/match-timeline";
import { getBoardPersistence } from "@/board/persistence/persistence";
import { getMapById, getMapByName } from "@/maps";
import { useAppStore } from "@/store";

/** What the person chose when a board with content meets a match it may not belong to. */
export type BoardChoice = "new" | "keep" | "cancel";

export type AskReason = "map" | "match" | "both";

/**
 * What loading a match does to the board:
 *  - `keep`: nothing (no board, or a board with content that fits this match);
 *  - `follow`: the board has no items, so nothing is lost: it moves to the match's map and is tied to the match;
 *  - `ask`: the board has items and they would sit on the wrong map or belong to another match. Never decided silently.
 */
export type BoardDecision = { kind: "keep" } | { kind: "follow" } | { kind: "ask"; reason: AskReason };

interface MapName {
  id: string | null;
  name: string;
}

/** The same map: ids when both are known, else names (ignoring case). */
export function sameMap(a: MapName, b: MapName): boolean {
  if (a.id && b.id) return a.id === b.id;
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
}

/** The catalog's id and name for the match's map when this build knows it, else what the match says. */
export function matchMapRef(match: MatchTimeline): { id: string; name: string } {
  const { id, name } = match.match.map;
  const known = (id ? getMapById(id) : undefined) ?? getMapByName(name);
  return known ? { id: known.id, name: known.name } : { id: id ?? "", name };
}

export function decideBoardPolicy(board: BoardDoc | null, match: MatchTimeline): BoardDecision {
  if (!board) return { kind: "keep" };
  if (board.items.length === 0) return { kind: "follow" };
  const mapDiffers = !sameMap(board.map, match.match.map);
  const matchDiffers = board.match_ref !== null && board.match_ref.match_id !== match.match.id;
  if (mapDiffers && matchDiffers) return { kind: "ask", reason: "both" };
  if (mapDiffers) return { kind: "ask", reason: "map" };
  if (matchDiffers) return { kind: "ask", reason: "match" };
  return { kind: "keep" };
}

/** Points the open board at the match's map and records which match it is for (id only; a board never copies data). */
export function tieBoardToMatch(match: MatchTimeline): void {
  const { board, setBoardMap } = useAppStore.getState();
  if (!board) return;
  const map = matchMapRef(match);
  if (!sameMap(board.map, { id: map.id || null, name: map.name })) setBoardMap(map);
  useAppStore.setState((state) =>
    state.board
      ? {
          board: {
            ...state.board,
            match_ref: { match_id: match.match.id, source_kind: match.source.kind },
          },
        }
      : state,
  );
}

/**
 * Applies the decision (and, for `ask`, the choice) to the board. Call it right before `setMatch`, so the board is
 * already on the right map when the match arrives. "new" saves the current board first (persistence flushes its
 * autosave) and opens an empty one for the match.
 */
export function applyBoardPolicy(decision: BoardDecision, choice: BoardChoice, match: MatchTimeline): void {
  if (decision.kind === "follow") {
    tieBoardToMatch(match);
  } else if (decision.kind === "ask" && choice === "new") {
    getBoardPersistence().newBoard();
    tieBoardToMatch(match);
  }
}
