import { useId, useState } from "react";
import type { SkippedItem } from "../types";
import { countWithUnit, skippedScopeLabel } from "./kinds";
import styles from "./FeedbackPanel.module.css";

/**
 * "What was left out": data the analysis could not use and counted instead of guessing. Counts are per kind and are
 * not added up (the same cast can be left out of two kinds).
 */
export function SkippedList({ items, defaultOpen }: { items: readonly SkippedItem[]; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const listId = useId();
  if (items.length === 0) return null;
  return (
    <section className={styles.skipped}>
      <button
        type="button"
        className={styles.skippedToggle}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(!open)}
      >
        <svg
          viewBox="0 0 12 12"
          width="12"
          height="12"
          aria-hidden="true"
          className={styles.chevron}
          data-open={open}
        >
          <path
            d="M3 4.5 6 7.5 9 4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
        What was left out
      </button>
      {open ? (
        <ul className={styles.skippedList} id={listId}>
          {items.map((item) => (
            <li key={`${item.kind}:${item.code}`} className={styles.skippedItem}>
              <p className={styles.skippedHead}>
                <span className={styles.skippedCount}>{countWithUnit(item.count, item.unit)}</span>
                <span className={styles.skippedScope}>{skippedScopeLabel(item.kind)}</span>
              </p>
              <p className={styles.skippedReason}>{item.reason}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
