import { useEffect, useRef, useState } from "react";
import { formatRelativeTime } from "@/board/persistence/relativeTime";
import buttons from "@/board/persistence/dialogButtons.module.css";
import { useAppStore } from "@/store";
import { formatBytes } from "./files";
import { openSampleMatch, openStoredMatch, removeStoredMatch } from "./importFlow";
import { useImportStore } from "./importStore";
import { STORED_HERE_ONLY } from "./errorText";
import { sourceLabel } from "./sourceLabel";
import type { StoredMatchSummary } from "./storage/matchStorage";
import styles from "./LibraryList.module.css";

/** `match.id` of the synthetic sample, to mark it "Open now" in its row. */
const SAMPLE_ID = "synthetic-ascent-001";

function describe(entry: StoredMatchSummary, now: number): string[] {
  const label = sourceLabel({ synthetic: entry.synthetic, source: { kind: entry.sourceKind } });
  return [
    `${entry.rounds} ${entry.rounds === 1 ? "round" : "rounds"}`,
    entry.synthetic ? "Synthetic sample" : (label ?? "Imported file"),
    `Imported ${formatRelativeTime(entry.importedAt, now)}`,
    formatBytes(entry.sizeBytes),
  ];
}

/**
 * The matches kept in this browser, most recent first, then the built-in sample. Opening one makes it the current
 * match; removing asks first, in the row, and says what it did.
 */
export function LibraryList() {
  const library = useImportStore((state) => state.library);
  const problem = useImportStore((state) => state.storageProblem);
  const notice = useImportStore((state) => state.libraryNotice);
  const currentId = useAppStore((state) => state.match?.match.id ?? null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  /** Where focus goes once the confirmation row is gone: the row's remove button, or the section after a removal. */
  const focusAfter = useRef<{ id: string | null } | null>(null);
  // Fixed when the dialog opens, so the times do not tick while someone reads them.
  const [now] = useState(() => Date.now());

  const entries = library ?? [];

  useEffect(() => {
    const wanted = focusAfter.current;
    if (!wanted || confirmingId !== null) return;
    focusAfter.current = null;
    const target = wanted.id
      ? sectionRef.current?.querySelector<HTMLElement>(`[data-remove-for="${CSS.escape(wanted.id)}"]`)
      : sectionRef.current;
    (target ?? sectionRef.current)?.focus();
  }, [confirmingId, library]);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className={styles.library}
      aria-labelledby="import-library-heading"
    >
      <div className={styles.header}>
        <h3 id="import-library-heading" className={styles.heading}>
          Matches in this browser
        </h3>
        <span className={styles.count} data-testid="library-count">
          {library === null ? "" : entries.length}
        </span>
      </div>

      {library !== null && entries.length === 0 ? (
        <p className={styles.empty} data-testid="library-empty">
          No imported matches yet. A match you import is kept here, so it is still open after a reload.
        </p>
      ) : (
        <ul className={styles.list} aria-label="Imported matches">
          {entries.map((entry) => {
            const confirming = confirmingId === entry.id;
            const title = `${entry.mapName}: ${entry.teamNames[0]} vs ${entry.teamNames[1]}`;
            return (
              <li key={entry.id} className={styles.row} data-testid="library-row" data-match-id={entry.id}>
                <div className={styles.info}>
                  <span className={styles.name} title={title}>
                    <span className={styles.map}>{entry.mapName}</span>
                    <span className={styles.teams}>
                      {entry.teamNames[0]} <span className={styles.vs}>vs</span> {entry.teamNames[1]}
                    </span>
                    {entry.id === currentId ? <span className={styles.current}>Open now</span> : null}
                  </span>
                  {confirming ? (
                    <span className={styles.confirm} role="alert">
                      Remove this match from this browser? It cannot be undone.
                    </span>
                  ) : (
                    <span className={styles.meta}>
                      {describe(entry, now).map((part) => (
                        <span key={part}>{part}</span>
                      ))}
                      {entry.volatile ? <span className={styles.volatile}>This visit only</span> : null}
                    </span>
                  )}
                </div>
                {confirming ? (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={`${buttons.button} ${styles.small}`}
                      autoFocus
                      onClick={() => {
                        setConfirmingId(null);
                        focusAfter.current = { id: entry.id };
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className={`${buttons.button} ${buttons.danger} ${styles.small}`}
                      onClick={() => {
                        setConfirmingId(null);
                        focusAfter.current = { id: null };
                        void removeStoredMatch(entry.id);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={`${buttons.button} ${styles.small}`}
                      aria-label={`Open ${title}`}
                      onClick={() => void openStoredMatch(entry.id)}
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      className={styles.remove}
                      aria-label={`Remove ${title}`}
                      title="Remove from this browser"
                      data-remove-for={entry.id}
                      onClick={() => setConfirmingId(entry.id)}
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
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className={styles.sample} data-testid="sample-row">
        <div className={styles.info}>
          <span className={styles.name}>
            <span className={styles.map}>Sample match</span>
            <span className={styles.teams}>Hand-written, not a real match</span>
            {currentId === SAMPLE_ID ? <span className={styles.current}>Open now</span> : null}
          </span>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={`${buttons.button} ${styles.small}`}
            data-testid="load-sample"
            onClick={() => void openSampleMatch()}
          >
            Load the sample match
          </button>
        </div>
      </div>

      <p className={styles.local} data-testid="stored-locally">
        {STORED_HERE_ONLY}
      </p>
      {problem ? (
        <p className={styles.problem} role="status" data-testid="storage-problem">
          {problem.message}
        </p>
      ) : null}
      {notice ? (
        <p
          className={notice.tone === "error" ? styles.problem : styles.noticeInfo}
          role={notice.tone === "error" ? "alert" : "status"}
          data-testid="library-notice"
        >
          {notice.message}
        </p>
      ) : null}
    </section>
  );
}
