import { useEffect } from "react";
import { usePersistenceStore } from "./persistenceStore";
import styles from "./NoticeToast.module.css";

/** How long an informational notice stays. Errors stay until dismissed. */
export const NOTICE_MS = 6000;

/** One short message about what the boards menu just did (or could not do). */
export function NoticeToast() {
  const notice = usePersistenceStore((state) => state.notice);
  const dismiss = usePersistenceStore((state) => state.dismissNotice);

  useEffect(() => {
    if (!notice || notice.tone === "error") return;
    const timer = setTimeout(dismiss, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, dismiss]);

  if (!notice) return null;
  return (
    <div
      key={notice.id}
      className={`${styles.toast} ${notice.tone === "error" ? styles.error : ""}`}
      role={notice.tone === "error" ? "alert" : "status"}
      data-testid="board-notice"
    >
      <span className={styles.message}>{notice.message}</span>
      <button type="button" className={styles.dismiss} aria-label="Dismiss message" onClick={dismiss}>
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
          <path
            d="m2 2 8 8M10 2l-8 8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}
