import { useAppStore } from "@/store";
import { redoShortcut, undoShortcut } from "./shortcutLabel";
import styles from "./HistoryButtons.module.css";

/** Undo and redo for the board, enabled by what the history holds. They act on tokens, drawings and notes alike. */
export function HistoryButtons() {
  const canUndo = useAppStore((state) => state.boardPast.length > 0 && state.boardGestureBase === null);
  const canRedo = useAppStore((state) => state.boardFuture.length > 0 && state.boardGestureBase === null);
  const undoBoard = useAppStore((state) => state.undoBoard);
  const redoBoard = useAppStore((state) => state.redoBoard);
  return (
    <div className={styles.group} role="group" aria-label="History">
      <button
        type="button"
        className={styles.button}
        onClick={undoBoard}
        disabled={!canUndo}
        aria-label="Undo"
        title={`Undo (${undoShortcut()})`}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
          <path
            d="M6 3.5 3 6.5l3 3M3.5 6.5H10a3.5 3.5 0 0 1 0 7H7"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <button
        type="button"
        className={styles.button}
        onClick={redoBoard}
        disabled={!canRedo}
        aria-label="Redo"
        title={`Redo (${redoShortcut()})`}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
          <path
            d="m10 3.5 3 3-3 3M12.5 6.5H6a3.5 3.5 0 0 0 0 7h3"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  );
}
