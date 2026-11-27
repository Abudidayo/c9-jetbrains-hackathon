import { DropOverlay } from "./DropOverlay";
import { ImportDialog } from "./ImportDialog";
import { openImportDialog } from "./importFlow";
import styles from "./ImportEntry.module.css";

/**
 * The top bar's way into importing: the "Import match" button, the dialog it opens and the full-window drop overlay.
 * Mounted once, in `shell/TopBar/TopBar.tsx`. The dialog and the overlay are fixed-position, so only the button takes
 * room in the bar.
 */
export function ImportEntry() {
  return (
    <>
      <button
        type="button"
        className={styles.button}
        data-testid="import-match-button"
        onClick={openImportDialog}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path
            d="M8 10.5V2.5m0 0L5 5.5m3-3 3 3M3 10v2.5A1 1 0 0 0 4 13.5h8a1 1 0 0 0 1-1V10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className={styles.label}>Import match</span>
      </button>
      <ImportDialog />
      <DropOverlay />
    </>
  );
}
