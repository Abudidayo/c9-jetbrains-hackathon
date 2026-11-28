import { useEffect, useId, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "@/store";
import { copyAvailability, copyMomentToBoard, mapOfMatch, type CopyTarget } from "./copyMoment";
import { ChevronIcon, CopyMomentIcon } from "./icons";
import styles from "./CopyMomentButton.module.css";

interface Props {
  /** Where the menu opens: `up` from a bar at the bottom of the board, `down` from the panel header. */
  opens: "up" | "down";
  className?: string;
}

/**
 * "Copy this moment": puts the players of the round and time on screen on the board as agent tokens. On an empty board
 * of the match's map it just does it; otherwise it asks whether to add them to this board or to open a new one.
 */
export function CopyMomentButton({ opens, className }: Props) {
  const availability = useAppStore(useShallow(copyAvailability));
  const matchMapName = useAppStore((state) => (state.match ? (mapOfMatch(state.match)?.name ?? null) : null));
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const run = (target: CopyTarget) => {
    setOpen(false);
    copyMomentToBoard(target);
  };

  const enabled = availability.ok;
  const needsChoice = availability.ok && availability.needsChoice;
  const title = availability.ok
    ? "Copy where the players stand now to the board as agent tokens"
    : availability.reason;

  return (
    <div ref={root} className={`${styles.root} ${className ?? ""}`}>
      <button
        type="button"
        className={styles.button}
        disabled={!enabled}
        title={title}
        aria-haspopup={needsChoice ? "menu" : undefined}
        aria-expanded={needsChoice ? open : undefined}
        aria-controls={needsChoice && open ? menuId : undefined}
        data-testid="copy-moment"
        onClick={() => (needsChoice ? setOpen((value) => !value) : run("here"))}
      >
        <CopyMomentIcon />
        <span>Copy this moment</span>
        {needsChoice ? <ChevronIcon /> : null}
      </button>
      {open && availability.ok ? (
        <div id={menuId} role="menu" className={`${styles.menu} ${opens === "up" ? styles.up : styles.down}`}>
          <button
            type="button"
            role="menuitem"
            className={styles.item}
            disabled={!availability.canCopyHere}
            data-testid="copy-moment-here"
            onClick={() => run("here")}
          >
            <span className={styles.itemTitle}>Onto this board</span>
            <span className={styles.itemHint}>
              {availability.hereReason ?? "Adds the tokens to what is here."}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.item}
            data-testid="copy-moment-new"
            onClick={() => run("new")}
          >
            <span className={styles.itemTitle}>Into a new board</span>
            <span className={styles.itemHint}>
              Saves this board, then opens a new one on {matchMapName ?? "the match's map"}.
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
