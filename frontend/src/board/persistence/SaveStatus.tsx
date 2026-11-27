import { usePersistenceStore } from "./persistenceStore";
import styles from "./SaveStatus.module.css";

const LABELS = {
  idle: "No changes yet",
  saved: "Saved",
  saving: "Saving...",
  "not-saved": "Not saved in this browser",
} as const;

/**
 * "Saved" / "Saving..." / "Not saved in this browser" (and "No changes yet" for an untouched empty board). All the texts
 * sit in one grid cell and only the current one is visible, so the box is always as wide as the longest and the top bar
 * never shifts when the status changes.
 */
export function SaveStatus() {
  const status = usePersistenceStore((state) => state.saveStatus);
  const problem = usePersistenceStore((state) => state.problem);
  return (
    <div
      className={styles.status}
      role="status"
      data-testid="save-status"
      data-status={status}
      title={status === "not-saved" ? problem?.message : undefined}
    >
      {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map((key) => (
        <span
          key={key}
          className={`${styles.label} ${key === "not-saved" ? styles.notSaved : (styles[key] ?? "")}`}
          data-active={status === key}
        >
          <span className={styles.dot} aria-hidden="true" />
          <span className={styles.text}>{LABELS[key]}</span>
        </span>
      ))}
      {status === "not-saved" && problem ? <span className="visually-hidden">{problem.message}</span> : null}
    </div>
  );
}
