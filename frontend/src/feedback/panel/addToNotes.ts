import type { BoardDoc, Note } from "@/contract/board-doc";
import type { MatchTimeline, Point } from "@/contract/match-timeline";
import { DEFAULT_COLOR } from "@/board/drawing/drawingStore";
import { newItemId } from "@/board/drawing/ids";
import { getMapById, normalizedToGame } from "@/maps";
import { useAppStore } from "@/store";
import type { Observation } from "../types";
import { firstMomentPoint } from "./highlightModel";

/** A pinned note shows while playback is within this many ms of its moment (BoardDoc `pin.window_ms`). */
export const NOTE_PIN_WINDOW_MS = 5000;

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** Centre of the match's map in game coordinates; the origin when the map is not in the catalogue. */
function mapCentre(match: MatchTimeline): Point {
  const map = match.match.map.id ? getMapById(match.match.map.id) : undefined;
  return map ? normalizedToGame(map, { nx: 0.5, ny: 0.5 }) : { x: 0, y: 0 };
}

/** The note an observation becomes: its sentence, at its first moment, pinned to that moment. */
export function noteForObservation(match: MatchTimeline, observation: Observation): Note {
  const ref = observation.rounds[0];
  const moment = ref?.moments[0];
  const at = firstMomentPoint(match, observation) ?? mapCentre(match);
  return {
    kind: "note",
    id: newItemId(),
    text: observation.sentence,
    x: round1(at.x),
    y: round1(at.y),
    color: DEFAULT_COLOR,
    pin: ref
      ? { round: ref.round, t_ms: Math.round(moment?.t_ms ?? 0), window_ms: NOTE_PIN_WINDOW_MS }
      : null,
  };
}

export type CanAddToNotes = { ok: true } | { ok: false; reason: string };

/**
 * A pinned note points at a match and a map, so it is only added to a board that belongs to this match: on the same
 * map, and not already tied to another match.
 */
export function canAddToNotes(board: BoardDoc | null, match: MatchTimeline): CanAddToNotes {
  if (!board) return { ok: false, reason: "There is no board to add notes to." };
  const mapId = match.match.map.id;
  if (board.map.id !== null && mapId !== null && board.map.id !== mapId) {
    return { ok: false, reason: "The board is on a different map than this match." };
  }
  if (board.match_ref !== null && board.match_ref.match_id !== match.match.id) {
    return { ok: false, reason: "The board is tied to a different match." };
  }
  return { ok: true };
}

/**
 * Puts the observation on the board as a pinned note: one undo step. If the board does not point at a match yet, it
 * now points at this one. Returns false (and changes nothing) when the board cannot take it.
 */
export function addObservationToNotes(match: MatchTimeline, observation: Observation): boolean {
  const { board, addBoardItems, setBoardMatchRef } = useAppStore.getState();
  if (!canAddToNotes(board, match).ok || !board) return false;
  if (board.match_ref === null)
    setBoardMatchRef({ match_id: match.match.id, source_kind: match.source.kind });
  addBoardItems([noteForObservation(match, observation)]);
  return true;
}
