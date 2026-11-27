import { useEffect, useId, useRef } from "react";
import styles from "./MapChangeDialog.module.css";

export type MapChangeChoice = "keep" | "clear" | "cancel";

interface Props {
  fromMap: string;
  toMap: string;
  itemCount: number;
  onChoose: (choice: MapChangeChoice) => void;
}

const FOCUSABLE = "button:not(:disabled)";

/**
 * Asks what to do with the board's items before the map changes: they are placed in the old map's game coordinates, so
 * on another map they would sit in meaningless places. A modal dialog: focus moves in (to the safe choice), Tab stays
 * inside, Escape and a click outside cancel, and focus returns to where it was.
 */
export function MapChangeDialog({ fromMap, toMap, itemCount, onChoose }: Props) {
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => previous?.focus();
  }, []);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onChoose("cancel");
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onChoose("cancel");
      }}
    >
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className={styles.title}>
          Switch to {toMap}?
        </h2>
        <p id={bodyId} className={styles.body}>
          This board has {itemCount} {itemCount === 1 ? "item" : "items"} placed on {fromMap}. They are stored
          as positions on that map, so on {toMap} they would land in meaningless places. Keep them anyway, or
          clear them first?
        </p>
        <div className={styles.actions}>
          <button type="button" className={styles.button} ref={cancelRef} onClick={() => onChoose("cancel")}>
            Cancel
          </button>
          <button type="button" className={styles.button} onClick={() => onChoose("keep")}>
            Keep items
          </button>
          <button
            type="button"
            className={`${styles.button} ${styles.danger}`}
            onClick={() => onChoose("clear")}
          >
            Clear items
          </button>
        </div>
      </div>
    </div>
  );
}
