import { useRef, useState } from "react";
import type { BoardSummary } from "./boardStorage";
import { formatRelativeTime } from "./relativeTime";
import { Modal } from "./Modal";
import buttons from "./dialogButtons.module.css";
import styles from "./OpenBoardDialog.module.css";

interface Props {
  boards: readonly BoardSummary[];
  currentId: string | null;
  onOpen: (id: string) => void;
  onDelete: (board: BoardSummary) => void;
  onClose: () => void;
}

/** The saved boards, most recently edited first. Arrow keys move between rows. */
export function OpenBoardDialog({ boards, currentId, onOpen, onDelete, onClose }: Props) {
  const listRef = useRef<HTMLUListElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // Fixed when the dialog opens, so the times do not tick while someone reads them.
  const [now] = useState(() => Date.now());

  const onListKeyDown = (event: React.KeyboardEvent) => {
    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-row-open]") ?? []);
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (index === -1) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? rows.length - 1
          : Math.min(rows.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)));
    rows[next]?.focus();
  };

  return (
    <Modal
      title="Open a board"
      width={560}
      onClose={onClose}
      initialFocus={boards.length > 0 ? undefined : closeRef}
    >
      {boards.length === 0 ? (
        <p className={styles.empty}>
          No saved boards yet. Boards you edit are saved in this browser automatically.
        </p>
      ) : (
        <ul className={styles.list} ref={listRef} onKeyDown={onListKeyDown} aria-label="Saved boards">
          {boards.map((board) => (
            <li key={board.id} className={styles.row} data-testid="board-row" data-board-id={board.id}>
              <button
                type="button"
                className={styles.open}
                data-row-open=""
                aria-current={board.id === currentId ? "true" : undefined}
                onClick={() => onOpen(board.id)}
              >
                <span className={styles.name} title={board.name}>
                  {board.name || "Untitled"}
                </span>
                {board.id === currentId ? <span className={styles.current}>Open now</span> : null}
                <span className={styles.meta}>
                  <span>{board.mapName}</span>
                  <span>
                    {board.itemCount} {board.itemCount === 1 ? "item" : "items"}
                  </span>
                  <span>Edited {formatRelativeTime(board.updatedAt, now)}</span>
                </span>
              </button>
              <button
                type="button"
                className={styles.delete}
                aria-label={`Delete "${board.name}"`}
                title="Delete board"
                onClick={() => onDelete(board)}
              >
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path
                    d="M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.5 8h5l.5-8"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={buttons.actions}>
        <button type="button" className={buttons.button} ref={closeRef} onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
