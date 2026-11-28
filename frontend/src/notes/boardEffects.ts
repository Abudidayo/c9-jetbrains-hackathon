import { useAppStore, type AppState } from "@/store";
import { makePin, DEFAULT_PIN_WINDOW_MS } from "./pin";
import { pinTarget } from "./pinActions";
import { useNotesStore } from "./notesStore";
import { getVisibleBoardItems } from "./visibility";

let suppressed = 0;

/**
 * Runs `action` with "pin new items" held back, for things that add items on purpose unpinned (copying a moment to the
 * board). The store notifies synchronously, so the flag only has to live for the duration of the call.
 */
export function withoutAutoPin<T>(action: () => T): T {
  suppressed += 1;
  try {
    return action();
  } finally {
    suppressed -= 1;
  }
}

/** True when `state.board.items` is an old array coming back (undo, redo, an abandoned gesture) and not a new edit. */
function isRestoredItems(state: AppState, previous: AppState): boolean {
  const items = state.board?.items;
  return (
    items === previous.boardPast[previous.boardPast.length - 1] ||
    items === previous.boardFuture[previous.boardFuture.length - 1] ||
    items === previous.boardGestureBase
  );
}

/**
 * "Pin new items": pins what was just added to the moment on screen.
 *
 * The item is added by whichever tool made it (one undo step, as always); this then rewrites it with its pin straight
 * in the store WITHOUT a history entry. The step already on the history stack is the board as it was before the
 * addition, so undo removes the item and redo brings it back as the pinned item that was current when it was undone:
 * creating and pinning stay one step.
 */
function autoPinNewItems(state: AppState, previous: AppState): void {
  if (suppressed > 0 || !useNotesStore.getState().pinNewItems) return;
  const board = state.board;
  const before = previous.board;
  if (!board || before?.id !== board.id || board.items === before.items) return;
  if (isRestoredItems(state, previous)) return;

  const known = new Set(before.items.map((item) => item.id));
  const fresh = new Set(
    board.items.filter((item) => item.pin === null && !known.has(item.id)).map((i) => i.id),
  );
  if (fresh.size === 0) return;

  const target = pinTarget(state);
  if (!target.ok) return;
  const pin = makePin(target.moment.roundNumber, target.moment.tMs, DEFAULT_PIN_WINDOW_MS);
  useAppStore.setState((current) => {
    if (current.board?.items !== board.items) return current;
    const items = current.board.items.map((item) => (fresh.has(item.id) ? { ...item, pin } : item));
    return { board: { ...current.board, items, match_ref: target.ref } };
  });
}

/** Whatever is selected must be visible: a pinned item that scrolls out of its window leaves the selection. */
function dropHiddenFromSelection(state: AppState): void {
  if (state.selectedItemIds.length === 0) return;
  const visible = new Set(getVisibleBoardItems(state).map((item) => item.id));
  const kept = state.selectedItemIds.filter((id) => visible.has(id));
  if (kept.length !== state.selectedItemIds.length) state.setSelectedItems(kept);
}

/** Starts the two store observers of this feature. Returns the function that stops them. */
export function installBoardEffects(): () => void {
  return useAppStore.subscribe((state, previous) => {
    autoPinNewItems(state, previous);
    dropHiddenFromSelection(useAppStore.getState());
  });
}
