import { useEffect } from "react";
import { isTypingTarget } from "@/shell/hooks/isTypingTarget";
import { useAppStore } from "@/store";
import { useDrawingStore } from "./drawingStore";
import {
  clearSelection,
  deleteSelection,
  duplicateSelection,
  nudgeSelection,
  selectAll,
  type NudgeDirection,
} from "./selectionActions";

const ARROWS: Record<string, NudgeDirection> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/** Keys are for the board when focus is on the page itself or on the board, not on a button, a menu or a field. */
function isBoardContext(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  return (
    target === document.body ||
    target === document.documentElement ||
    target.closest("[data-testid='board-stage']") !== null
  );
}

/**
 * Keyboard for the selection, active whatever tool is: Delete / Backspace removes, arrows nudge (Shift: ten pixels),
 * Ctrl / Cmd + D duplicates, Ctrl / Cmd + A selects all, Escape clears. Ignored while typing in a field. The listener
 * runs first (capture) so the arrows nudge a selection instead of panning the map, which they do when nothing is selected.
 * Holding an arrow key is one undo step.
 */
export function useSelectionKeyboard(): void {
  useEffect(() => {
    let ownsGesture = false;
    const endNudge = () => {
      if (!ownsGesture) return;
      ownsGesture = false;
      useAppStore.getState().endBoardGesture();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        isTypingTarget(event.target) ||
        !isBoardContext(event.target)
      )
        return;
      const state = useAppStore.getState();
      const hasSelection = state.selectedItemIds.length > 0;
      const command = event.metaKey || event.ctrlKey;
      const key = event.key;
      let handled = true;

      if (command && !event.altKey && key.toLowerCase() === "d") {
        if (hasSelection) duplicateSelection();
        else handled = false;
      } else if (command && !event.altKey && key.toLowerCase() === "a") {
        if ((state.board?.items.length ?? 0) > 0) selectAll();
        else handled = false;
      } else if (command || event.altKey) {
        handled = false;
      } else if (key === "Escape") {
        // Not `handled`: other Escape listeners (a stroke in progress) still run.
        if (hasSelection && !useDrawingStore.getState().noteEditor) clearSelection();
        handled = false;
      } else if ((key === "Delete" || key === "Backspace") && hasSelection) {
        deleteSelection();
      } else if (key in ARROWS && hasSelection) {
        if (!ownsGesture && state.boardGestureBase === null) {
          state.beginBoardGesture();
          ownsGesture = true;
        }
        nudgeSelection(ARROWS[key]!, event.shiftKey);
      } else {
        handled = false;
      }

      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key in ARROWS) endNudge();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", endNudge);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", endNudge);
      endNudge();
    };
  }, []);
}
