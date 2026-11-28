import { importDroppedFiles } from "./importFlow";
import { isBusy, useImportStore } from "./importStore";
import { useWindowFileDrop } from "./useWindowFileDrop";

/** Another modal dialog (the boards menu's import, the map change question) is open and has its own say over drops. */
const noOtherModal = () =>
  useImportStore.getState().open || document.querySelector('[aria-modal="true"]') === null;
import styles from "./DropOverlay.module.css";

/**
 * Covers the whole window while a file is dragged over it, and imports it when it is dropped. Mounted once, with the
 * import button. It reacts to file drags only, so the token palette's own drag and drop onto the map is untouched.
 */
export function DropOverlay() {
  const busy = useImportStore((state) => isBusy(state.phase));
  const dragging = useWindowFileDrop(importDroppedFiles, !busy, noOtherModal);
  if (!dragging) return null;
  return (
    <div className={styles.overlay} data-testid="drop-overlay" aria-hidden="true">
      <div className={styles.card}>
        <svg className={styles.icon} viewBox="0 0 24 24" width="32" height="32">
          <path
            d="M12 16V5m0 0-4 4m4-4 4 4M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <p className={styles.title}>Drop a match file to import it</p>
        <p className={styles.note}>It is read in your browser and stays on this device.</p>
      </div>
    </div>
  );
}
