import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "@/store";
import { CopyMomentButton } from "./CopyMomentButton";
import { useNotesStore } from "./notesStore";
import { pinTarget } from "./pinActions";
import { PinIcon } from "./icons";
import styles from "./NotesBoardChrome.module.css";

/** How long the result of a copy stays over the board. The panel keeps it until the next copy. */
const REPORT_VISIBLE_MS = 8000;

/** What the last "copy this moment" did, over the bars for a few seconds (the panel keeps it longer). */
export function CopyReportChip() {
  const report = useNotesStore((state) => state.copyReport);
  const [dismissedId, setDismissedId] = useState(0);
  const reportId = report?.id ?? 0;
  useEffect(() => {
    if (reportId === 0) return;
    const timer = setTimeout(() => setDismissedId(reportId), REPORT_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [reportId]);
  if (!report || report.id === dismissedId) return null;
  return (
    <p className={styles.report} role="status" data-testid="moment-report">
      {report.text}
      <button
        type="button"
        className={styles.dismiss}
        aria-label="Dismiss"
        onClick={() => setDismissedId(report.id)}
      >
        &times;
      </button>
    </p>
  );
}

/**
 * Always-there controls for working on a moment (once a match is loaded): the "Pin new items" mode, and copying the
 * moment on screen to the board. The mode is explicit and off by default; it is never switched on by pausing.
 */
export function MomentBar() {
  const pinNewItems = useNotesStore((state) => state.pinNewItems);
  const setPinNewItems = useNotesStore((state) => state.setPinNewItems);
  const hasMatch = useAppStore((state) => state.match !== null);
  const status = useAppStore(
    useShallow((state) => {
      const target = pinTarget(state);
      return { ok: target.ok, reason: target.ok ? "" : target.reason };
    }),
  );

  if (!hasMatch) return null;
  const on = pinNewItems && status.ok;
  return (
    <div className={styles.bar} role="toolbar" aria-label="Work on this moment" data-testid="moment-bar">
      <button
        type="button"
        className={`${styles.toggle} ${on ? styles.toggleOn : ""}`}
        role="switch"
        aria-checked={on}
        disabled={!status.ok}
        title={
          status.ok
            ? "While on, everything you place, draw or write is pinned to the moment on screen"
            : status.reason
        }
        data-testid="pin-new-items"
        onClick={() => setPinNewItems(!pinNewItems)}
      >
        <PinIcon />
        Pin new items
      </button>
      <span className={styles.rule} aria-hidden="true" />
      <CopyMomentButton opens="up" />
    </div>
  );
}
