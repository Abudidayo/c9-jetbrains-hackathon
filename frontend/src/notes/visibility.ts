import { useShallow } from "zustand/react/shallow";
import type { BoardDoc } from "@/contract/board-doc";
import type { MatchTimeline } from "@/contract/match-timeline";
import { getRoundEndMs } from "@/playback/engine/roundIndex";
import { playbackClock } from "@/playback/clock/playbackClock";
import { useAppStore, type AppState } from "@/store";
import type { BoardItem } from "@/store/boardEditSlice";
import { isItemVisibleAt, type Moment } from "./pin";

export type MatchRef = NonNullable<BoardDoc["match_ref"]>;

/**
 * Whether a board's pins can be resolved against what is loaded. A pin is a round number and a time in "the match the
 * board names", so it means nothing unless that exact match is loaded.
 *  - `resolved`: the loaded match is the one the board names.
 *  - `no-match`: nothing is loaded.
 *  - `other-match`: another match is loaded.
 *  - `unbound`: a match is loaded but the board names none (it has no pins yet, or it is a damaged file).
 */
export type PinResolution =
  | { status: "resolved" }
  | { status: "no-match"; expected: MatchRef | null }
  | { status: "other-match"; expected: MatchRef; loadedId: string }
  | { status: "unbound" };

/** A match is "the same match" by id; the source kind is shown to the person but does not decide (see README). */
export function resolvePins(ref: BoardDoc["match_ref"], match: MatchTimeline | null): PinResolution {
  if (!match) return { status: "no-match", expected: ref };
  if (ref === null) return { status: "unbound" };
  if (ref.match_id !== match.match.id) {
    return { status: "other-match", expected: ref, loadedId: match.match.id };
  }
  return { status: "resolved" };
}

/** The match reference a board gets when something is pinned to the loaded match. */
export function matchRefOf(match: MatchTimeline): MatchRef {
  return { match_id: match.match.id, source_kind: match.source.kind };
}

type PlaybackView = Pick<AppState, "board" | "match" | "roundIndex" | "tMs">;

export const hasPinnedItems = (items: readonly BoardItem[] | undefined): boolean =>
  (items ?? []).some((item) => item.pin !== null);

/** Where playback is in the match the board names: null when that match is not the loaded one (or has no such round). */
export function currentMoment(state: PlaybackView, tMs: number = state.tMs): Moment | null {
  const { board, match } = state;
  if (!board || resolvePins(board.match_ref, match).status !== "resolved") return null;
  const round = match?.rounds[state.roundIndex];
  return round ? { roundNumber: round.number, tMs } : null;
}

/** The exact time of the round on screen: the clock while playing (the store copy is throttled), else the store's. */
export const exactTimeMs = (state: Pick<AppState, "playing" | "tMs">): number =>
  state.playing ? playbackClock.getTime() : state.tMs;

/** The end of the round on screen, 0 without a match. */
export const currentRoundEndMs = (state: Pick<AppState, "match" | "roundIndex">): number =>
  getRoundEndMs(state.match, state.roundIndex);

/**
 * The board's items that are shown now: every unpinned item, and the pinned ones whose moment is on screen. This is THE
 * source for drawing and for hit testing (select, marquee, eraser), so what is hidden can be neither seen nor touched.
 * Without pins it is `board.items` itself (the same array), so a board without pins costs nothing.
 */
export function getVisibleBoardItems(state: PlaybackView): readonly BoardItem[] {
  const items = state.board?.items;
  if (!items) return [];
  if (!hasPinnedItems(items)) return items;
  const moment = currentMoment(state);
  return items.filter((item) => isItemVisibleAt(item, moment));
}

/** The visible items as a hook. It re-renders only when the set of visible items changes, not on every clock tick. */
export function useVisibleBoardItems(): readonly BoardItem[] {
  return useAppStore(useShallow(getVisibleBoardItems));
}
