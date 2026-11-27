import { useEffect, useRef } from "react";
import { Modal } from "@/board/persistence/Modal";
import buttons from "@/board/persistence/dialogButtons.module.css";
import { useAppStore } from "@/store";
import { ERROR_HEADINGS, PRIVACY_STATEMENT, STORED_HERE_ONLY } from "./errorText";
import { formatBytes } from "./files";
import {
  answerBoardQuestion,
  cancelActivity,
  closeImportDialog,
  resetImportPhase,
  retryLastImport,
  startImport,
} from "./importFlow";
import { useImportStore, type BoardQuestion, type ImportPhase } from "./importStore";
import { LibraryList } from "./LibraryList";
import { MAX_MATCH_JSON_BYTES } from "./matchTimelineJson.importer";
import { acceptAttribute, listImporters } from "./registry";
import { sourceLabel } from "./sourceLabel";
import styles from "./ImportDialog.module.css";

const TITLES: Record<ImportPhase["kind"], string> = {
  idle: "Import a match",
  running: "Working on it",
  choosing: "Use your board with this match?",
  error: "This file could not be imported",
  success: "Match imported",
};

function boardQuestionText(q: BoardQuestion): string {
  const items = `${q.itemCount} ${q.itemCount === 1 ? "item" : "items"}`;
  const board = `"${q.boardName}" has ${items}`;
  const lead =
    q.reason === "map"
      ? `${board} placed on ${q.boardMapName}, but this match (${q.matchLabel}) is on ${q.matchMapName}, so they would sit in meaningless places.`
      : q.reason === "match"
        ? `${board} placed for a different match, not for this one (${q.matchLabel}).`
        : `${board} placed on ${q.boardMapName} for a different match. This match (${q.matchLabel}) is on ${q.matchMapName}.`;
  return `${lead} A new board starts empty on ${q.matchMapName}; your current board stays saved.`;
}

/** What a screen reader hears when the phase changes. */
function announcement(phase: ImportPhase): string {
  switch (phase.kind) {
    case "running":
      return `${phase.stage}.`;
    case "choosing":
      return "Choose what to do with your board.";
    case "error":
      return `${ERROR_HEADINGS[phase.code]}. ${phase.message}`;
    case "success":
      return `Imported ${phase.summary.mapName}.`;
    default:
      return "";
  }
}

/** Import dialog: choose or drop a file, watch it load, fix a problem, answer the board question, open an earlier match. */
export function ImportDialog() {
  const open = useImportStore((state) => state.open);
  return open ? <DialogBody /> : null;
}

function DialogBody() {
  const phase = useImportStore((state) => state.phase);
  const primaryRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Each view has one control that should have focus; when the view changes (the dialog stays open), move it there.
  const kind = phase.kind;
  useEffect(() => {
    primaryRef.current?.focus();
  }, [kind]);

  const pickFile = () => inputRef.current?.click();

  const onClose = () => {
    if (phase.kind === "running" || phase.kind === "choosing") cancelActivity();
    else closeImportDialog();
  };

  return (
    <Modal
      title={TITLES[phase.kind]}
      width={580}
      onClose={onClose}
      closeOnBackdrop={phase.kind === "idle" || phase.kind === "error" || phase.kind === "success"}
      description={phase.kind === "choosing" ? boardQuestionText(phase.question) : PRIVACY_STATEMENT}
    >
      <div className={styles.live} role="status" aria-live="polite" aria-atomic="true">
        {announcement(phase)}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={acceptAttribute()}
        className={styles.input}
        data-testid="import-input"
        aria-label="Match file"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = ""; // choosing the same file again must fire again
          if (file) void startImport(file);
        }}
      />
      {phase.kind === "idle" ? <IdleView primaryRef={primaryRef} onPick={pickFile} /> : null}
      {phase.kind === "running" ? <RunningView phase={phase} primaryRef={primaryRef} /> : null}
      {phase.kind === "choosing" ? <ChoosingView primaryRef={primaryRef} /> : null}
      {phase.kind === "error" ? <ErrorView phase={phase} primaryRef={primaryRef} onPick={pickFile} /> : null}
      {phase.kind === "success" ? <SuccessView phase={phase} primaryRef={primaryRef} /> : null}
    </Modal>
  );
}

interface RefProps {
  primaryRef: React.MutableRefObject<HTMLElement | null>;
}

function IdleView({ primaryRef, onPick }: RefProps & { onPick: () => void }) {
  const importers = listImporters();
  return (
    <>
      <div className={styles.zone} data-testid="import-zone">
        <svg className={styles.zoneIcon} viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
          <path
            d="M12 16V5m0 0-4 4m4-4 4 4M5 15v3.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V15"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <p className={styles.hint}>Drop a match file anywhere in this window, or</p>
        <button
          type="button"
          className={`${buttons.button} ${styles.primary}`}
          ref={(node) => {
            primaryRef.current = node;
          }}
          data-testid="choose-file"
          onClick={onPick}
        >
          Choose file...
        </button>
        <ul className={styles.accepted} aria-label="Accepted file types">
          {importers.map((importer) => (
            <li key={importer.id} data-testid="accepted-type">
              <span className={styles.ext}>{importer.extensions.join(", ")}</span> {importer.label}
              {importer.note ? <span className={styles.note}>, {importer.note}</span> : null}
            </li>
          ))}
        </ul>
        <p className={styles.limit}>Up to {formatBytes(MAX_MATCH_JSON_BYTES)}.</p>
      </div>
      <LibraryList />
      <div className={buttons.actions}>
        <button type="button" className={buttons.button} onClick={closeImportDialog}>
          Close
        </button>
      </div>
    </>
  );
}

function RunningView({ phase, primaryRef }: RefProps & { phase: Extract<ImportPhase, { kind: "running" }> }) {
  const determinate = phase.fraction !== null;
  return (
    <>
      <div className={styles.running} data-testid="import-progress">
        <p className={styles.what} title={phase.what}>
          {phase.what}
        </p>
        <p className={styles.stage} data-testid="import-stage">
          {phase.stage}...
        </p>
        <div
          className={`${styles.bar} ${determinate ? "" : styles.indeterminate}`}
          role="progressbar"
          aria-label="Import progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={determinate ? Math.round(phase.fraction! * 100) : undefined}
          aria-valuetext={determinate ? undefined : phase.stage}
        >
          <div
            className={styles.fill}
            style={determinate ? { width: `${Math.round(phase.fraction! * 100)}%` } : undefined}
          />
        </div>
      </div>
      <div className={buttons.actions}>
        <button
          type="button"
          className={buttons.button}
          ref={(node) => {
            primaryRef.current = node;
          }}
          data-testid="import-cancel"
          onClick={cancelActivity}
        >
          Cancel
        </button>
      </div>
    </>
  );
}

function ChoosingView({ primaryRef }: RefProps) {
  return (
    <div className={buttons.actions} data-testid="board-question">
      <button
        type="button"
        className={buttons.button}
        data-testid="board-cancel"
        onClick={() => answerBoardQuestion("cancel")}
      >
        Cancel import
      </button>
      <button
        type="button"
        className={buttons.button}
        data-testid="board-keep"
        onClick={() => answerBoardQuestion("keep")}
      >
        Keep this board
      </button>
      <button
        type="button"
        className={`${buttons.button} ${styles.primary}`}
        ref={(node) => {
          primaryRef.current = node;
        }}
        data-testid="board-new"
        onClick={() => answerBoardQuestion("new")}
      >
        Open a new board for this match
      </button>
    </div>
  );
}

function ErrorView({
  phase,
  primaryRef,
  onPick,
}: RefProps & { phase: Extract<ImportPhase, { kind: "error" }>; onPick: () => void }) {
  const current = useAppStore((state) => state.match);
  return (
    <>
      <div className={styles.error} role="alert" data-testid="import-error" data-code={phase.code}>
        <p className={styles.errorTitle}>{ERROR_HEADINGS[phase.code]}</p>
        <p className={styles.errorMessage}>{phase.message}</p>
        {phase.details.length > 0 ? (
          <ul className={styles.errorList}>
            {phase.details.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}
        <p className={styles.errorNote}>
          Nothing was changed
          {current ? `: ${current.match.map.name} is still open.` : "."}
        </p>
      </div>
      <div className={buttons.actions}>
        <button type="button" className={buttons.button} onClick={closeImportDialog}>
          Close
        </button>
        {phase.retryable ? (
          <button
            type="button"
            className={buttons.button}
            onClick={retryLastImport}
            data-testid="import-again"
          >
            Try again
          </button>
        ) : null}
        <button
          type="button"
          className={`${buttons.button} ${styles.primary}`}
          ref={(node) => {
            primaryRef.current = node;
          }}
          data-testid="import-retry"
          onClick={onPick}
        >
          Choose another file...
        </button>
      </div>
    </>
  );
}

function SuccessView({ phase, primaryRef }: RefProps & { phase: Extract<ImportPhase, { kind: "success" }> }) {
  const { summary } = phase;
  const label = sourceLabel({ synthetic: summary.synthetic, source: { kind: summary.sourceKind } });
  return (
    <>
      <div className={styles.success} data-testid="import-success">
        <svg className={styles.check} viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path
            d="m7.5 12.5 3 3 6-6.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <div className={styles.successText}>
          <p className={styles.successTitle}>
            {summary.mapName}: {summary.teamNames[0]} vs {summary.teamNames[1]}
          </p>
          <p className={styles.successMeta}>
            {summary.rounds} {summary.rounds === 1 ? "round" : "rounds"}
            {summary.synthetic ? " · Synthetic sample" : label ? ` · ${label}` : ""}
            {` · ${formatBytes(summary.sizeBytes)}`}
          </p>
          {phase.persisted ? (
            <p className={styles.successNote}>
              {phase.replaced ? "Updated the copy already kept in this browser. " : ""}
              {STORED_HERE_ONLY}
            </p>
          ) : (
            <p className={styles.successWarning} data-testid="not-persisted">
              This browser would not keep the match, so it stays open for this visit only.
            </p>
          )}
          {phase.unnamedPlayers ? (
            <p className={styles.successNote}>
              This file has no player names, so players are shown by seat and agent, for example Player 3
              (Jett).
            </p>
          ) : null}
        </div>
      </div>
      <div className={buttons.actions}>
        <button
          type="button"
          className={buttons.button}
          onClick={resetImportPhase}
          data-testid="import-another"
        >
          Import another
        </button>
        <button
          type="button"
          className={`${buttons.button} ${styles.primary}`}
          ref={(node) => {
            primaryRef.current = node;
          }}
          data-testid="import-done"
          onClick={closeImportDialog}
        >
          Done
        </button>
      </div>
    </>
  );
}
