import type { MatchTimeline } from "@/contract/match-timeline";
import { getRoundEndMs } from "@/playback/engine/roundIndex";
import { useAppStore, type AppState } from "@/store";
import type { BoardItem } from "@/store/boardEditSlice";
import {
  DEFAULT_PIN_WINDOW_MS,
  WHOLE_ROUND,
  makePin,
  windowFor,
  type Moment,
  type Pin,
  type PinWindowChoice,
} from "./pin";
import {
  currentRoundEndMs,
  exactTimeMs,
  hasPinnedItems,
  matchRefOf,
  resolvePins,
  type MatchRef,
} from "./visibility";

/** Where a new pin would go, or why none can be made right now (shown to the person as it is). */
export type PinTarget =
  { ok: true; moment: Moment; ref: MatchRef; endMs: number } | { ok: false; reason: string };

/**
 * The moment a pin made now would get. It needs a loaded match, and that match must be the one the board's pins already
 * name: one board points at one match. A board with no pins left may be pointed at another match.
 */
export function pinTarget(state: AppState): PinTarget {
  const { board, match } = state;
  if (!board) return { ok: false, reason: "There is no board to pin to." };
  if (!match) return { ok: false, reason: "Load a match to pin items to a moment of it." };
  const round = match.rounds[state.roundIndex];
  if (!round) return { ok: false, reason: "The loaded match has no rounds to pin to." };
  const resolution = resolvePins(board.match_ref, match);
  if (resolution.status === "other-match" && hasPinnedItems(board.items)) {
    return {
      ok: false,
      reason: `This board's pins belong to match ${resolution.expected.match_id}. Load that match, or start a new board, to pin here.`,
    };
  }
  const endMs = currentRoundEndMs(state);
  const tMs = Math.min(Math.max(exactTimeMs(state), 0), endMs);
  return { ok: true, moment: { roundNumber: round.number, tMs }, ref: matchRefOf(match), endMs };
}

/** The index of a round by its NUMBER (numbers may repeat or skip), preferring `preferred` when it has that number. */
export function roundIndexOfNumber(
  match: MatchTimeline,
  roundNumber: number,
  preferred: number | null = null,
): number {
  if (preferred !== null && match.rounds[preferred]?.number === roundNumber) return preferred;
  return match.rounds.findIndex((round) => round.number === roundNumber);
}

const store = () => useAppStore.getState();

/** Makes the board name the match its pins refer to. Not an undo step (board metadata). */
export function bindBoardToMatch(ref: MatchRef): void {
  store().setBoardMatchRef(ref);
}

/** The pin an item gets from `target`, keeping its own window unless one is chosen. */
function pinFor(
  item: BoardItem,
  target: Extract<PinTarget, { ok: true }>,
  choice: PinWindowChoice | null,
): Pin {
  const window =
    choice !== null
      ? windowFor(choice, target.moment.tMs, target.endMs)
      : (item.pin?.window_ms ?? DEFAULT_PIN_WINDOW_MS);
  return makePin(target.moment.roundNumber, target.moment.tMs, window);
}

/**
 * Pins items to the moment on screen: one undo step. Items that already have a pin move to this moment and keep their
 * window; `choice` sets the window of all of them. The board is pointed at the loaded match. Returns whether it pinned.
 */
export function pinItems(ids: readonly string[], choice: PinWindowChoice | null = null): boolean {
  const target = pinTarget(store());
  if (!target.ok || ids.length === 0) return false;
  const chosen = new Set(ids);
  bindBoardToMatch(target.ref);
  store().editBoardItems((items) =>
    items.some((item) => chosen.has(item.id))
      ? items.map((item) => (chosen.has(item.id) ? { ...item, pin: pinFor(item, target, choice) } : item))
      : items,
  );
  return true;
}

/** Makes items always visible again: one undo step. */
export function unpinItems(ids: readonly string[]): void {
  const chosen = new Set(ids);
  store().editBoardItems((items) =>
    items.some((item) => chosen.has(item.id) && item.pin !== null)
      ? items.map((item) => (chosen.has(item.id) && item.pin ? { ...item, pin: null } : item))
      : items,
  );
}

/** Changes how long pinned items stay visible around their moment: one undo step. Unpinned items are left alone. */
export function setPinWindow(ids: readonly string[], choice: PinWindowChoice): void {
  const { match, roundIndex } = store();
  const chosen = new Set(ids);
  store().editBoardItems((items) => {
    let changed = false;
    const next = items.map((item) => {
      if (!chosen.has(item.id) || !item.pin) return item;
      const index = match ? roundIndexOfNumber(match, item.pin.round, roundIndex) : -1;
      // Without the round at hand, "whole round" cannot be worked out: the window stays as it is.
      if (choice === WHOLE_ROUND && index === -1) return item;
      const endMs = match ? getRoundEndMs(match, index) : 0;
      const window = windowFor(choice, item.pin.t_ms, endMs);
      if (window === item.pin.window_ms) return item;
      changed = true;
      return { ...item, pin: { ...item.pin, window_ms: window } };
    });
    return changed ? next : items;
  });
}
