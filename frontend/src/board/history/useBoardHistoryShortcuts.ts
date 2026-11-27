import { useEffect } from "react";
import { useAppStore } from "@/store";

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/** Ctrl or Cmd + Z undoes, with Shift (or Ctrl + Y) it redoes. Ignored while the user types in a field or a dialog is open. */
export function useBoardHistoryShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || isTyping(event.target)) return;
      // A dialog is open: the board behind it is not what the user is working on.
      if (document.querySelector('[aria-modal="true"], dialog[open]')) return;
      const key = event.key.toLowerCase();
      const redo = (key === "z" && event.shiftKey) || (key === "y" && !event.shiftKey);
      const undo = key === "z" && !event.shiftKey;
      if (!undo && !redo) return;
      event.preventDefault();
      if (undo) useAppStore.getState().undoBoard();
      else useAppStore.getState().redoBoard();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
