import { useEffect, useRef, useState } from "react";
import { useAppStore } from "@/store";
import { MAX_BOARD_NAME_LENGTH, getBoardPersistence } from "./persistence";
import styles from "./BoardNameField.module.css";

/** The board's name; click to rename. Enter keeps the new name, Escape (or an empty name) goes back to the old one. */
export function BoardNameField() {
  const name = useAppStore((state) => state.board?.name ?? "");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Enter and Escape end the edit themselves; the blur that follows must not commit a second time.
  const finished = useRef(false);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const start = () => {
    finished.current = false;
    setDraft(name);
    setEditing(true);
  };

  const finish = (commit: boolean, returnFocus: boolean) => {
    if (finished.current) return;
    finished.current = true;
    if (commit) getBoardPersistence().renameBoard(draft);
    setEditing(false);
    if (returnFocus) requestAnimationFrame(() => buttonRef.current?.focus());
  };

  if (editing) {
    return (
      <div className={styles.field}>
        <input
          ref={inputRef}
          className={styles.input}
          value={draft}
          maxLength={MAX_BOARD_NAME_LENGTH}
          aria-label="Board name"
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              finish(true, true);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              finish(false, true);
            }
          }}
          onBlur={() => finish(true, false)}
        />
      </div>
    );
  }

  return (
    <div className={styles.field}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.name}
        title={name}
        aria-label={`Board name: ${name}. Click to rename.`}
        data-testid="board-name"
        onClick={start}
      >
        <span className={styles.text}>{name}</span>
        <svg className={styles.pencil} viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          <path
            d="m10.5 3 2.5 2.5L6 12.5l-3 .5.5-3z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  );
}
