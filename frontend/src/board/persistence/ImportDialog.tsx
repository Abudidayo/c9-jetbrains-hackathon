import { useRef, useState } from "react";
import { Modal } from "./Modal";
import buttons from "./dialogButtons.module.css";
import styles from "./ImportDialog.module.css";

export interface ImportFailure {
  title: string;
  details: string[];
}

interface Props {
  /** Resolves to null when the board was imported (the caller closes the dialog), else what went wrong. */
  onImport: (file: File) => Promise<ImportFailure | null>;
  onClose: () => void;
}

/** Choose or drop a board file. A bad file shows what is wrong and changes nothing. */
export function ImportDialog({ onImport, onClose }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [failure, setFailure] = useState<ImportFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const run = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      setFailure(await onImport(file));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Import a board"
      width={500}
      onClose={onClose}
      description="Choose a board file exported from Motif Scout. It is added as a new board and opened; boards you already have are never overwritten."
    >
      <div
        className={`${styles.zone} ${dragging ? styles.dragging : ""}`}
        data-testid="import-zone"
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void run(event.dataTransfer.files[0]);
        }}
      >
        <svg className={styles.icon} viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
          <path
            d="M12 16V5m0 0-4 4m4-4 4 4M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <p className={styles.hint}>{dragging ? "Drop to import" : "Drop a board file here, or"}</p>
        <button
          type="button"
          className={buttons.button}
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? "Importing..." : "Choose file..."}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          className={styles.input}
          data-testid="import-input"
          aria-label="Board file"
          tabIndex={-1}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = ""; // choosing the same file again must fire again
            void run(file);
          }}
        />
      </div>
      {failure ? (
        <div className={styles.error} role="alert" data-testid="import-error">
          <p className={styles.errorTitle}>{failure.title}</p>
          {failure.details.length > 0 ? (
            <ul className={styles.errorList}>
              {failure.details.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          <p className={styles.errorNote}>Nothing was changed.</p>
        </div>
      ) : null}
      <div className={buttons.actions}>
        <button type="button" className={buttons.button} onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
