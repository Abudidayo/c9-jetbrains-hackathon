import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { NOTE_WIDTH, placeNote, type NotePlace, type Rect } from "./snapshotView";
import { useFocusTrap } from "./useFocusTrap";

interface SnapshotNoteProps {
  title: string;
  /** What the in-game clock showed at the snapshot's moment, under the title, for a snapshot that draws one. */
  clock?: ReactNode;
  /** The snapshot's picture, drawn from the match data. */
  picture: ReactNode;
  /** Where what was picked is on screen now. The note sits beside it and never over it. */
  pick: () => Rect;
  /** The side the note tries first. */
  prefer: "left" | "right";
  /** The part of the screen the note stays inside. */
  bounds: () => Rect;
  /** The evaluation is read and can take the snapshot. */
  canSave: boolean;
  /** The evaluation could not be read, so nothing can be saved to it yet. */
  problem: { message: string; retry: () => void } | null;
  /** The snapshot is on its way to the evaluation. It can't be cancelled then: the service may already have it. */
  saving: boolean;
  /** Why the last try to save did not work, in plain words. The note stays open with its text. */
  failure: string | null;
  save: (note: string) => void;
  cancel: () => void;
}

/** Little homie writes notes once the assistant is built (C9-46). Until then the button says why it is off. */
export const LITTLE_HOMIE_LATER = "Little homie can't write notes yet. Write your own, or leave it empty.";

function CloseIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The note for a snapshot: its title, its picture, a note, and Cancel, Let little homie write it, and Save to
 * Evaluations, in that order. It opens beside what was picked. Escape cancels; Ctrl or Cmd with Enter saves. The
 * keyboard stays in the note until it closes. While it is saving it can't be cancelled, and says so.
 */
export function SnapshotNote({
  title, clock, picture, pick, prefer, bounds, canSave, problem, saving, failure, save, cancel,
}: SnapshotNoteProps) {
  const [note, setNote] = useState("");
  const [place, setPlace] = useState<NotePlace | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const reasonId = useId();
  const latest = useRef({ pick, prefer, bounds, cancel, saving });
  useLayoutEffect(() => {
    latest.current = { pick, prefer, bounds, cancel, saving };
  });
  useFocusTrap(box);

  // Placed once its height is known, and again whenever the picture loads or the window changes size.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const fit = () => {
      const { pick, prefer, bounds } = latest.current;
      const height = Math.max(element.scrollHeight, element.offsetHeight);
      const next = placeNote(pick(), height, bounds(), prefer);
      setPlace((current) => current && current.left === next.left && current.top === next.top
        && current.width === next.width && current.maxHeight === next.maxHeight && current.cramped === next.cramped
        ? current : next);
    };
    fit();
    const content = element.firstElementChild;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    if (content) observer?.observe(content);
    window.addEventListener("resize", fit);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);

  // The note takes the focus once it is in its place: a note still out of sight can't take it.
  const placed = place !== null;
  useEffect(() => {
    if (placed) text.current?.focus({ preventScroll: true });
  }, [placed]);

  // Escape cancels wherever the focus is, before anything under the note sees the key.
  useEffect(() => {
    const keys = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (!latest.current.saving) latest.current.cancel();
    };
    document.addEventListener("keydown", keys, true);
    return () => document.removeEventListener("keydown", keys, true);
  }, []);

  // The note grows with its text, from three lines.
  useLayoutEffect(() => {
    const element = text.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [note]);

  const ready = canSave && !saving;
  const stop = () => !saving && cancel();
  const waitWords = saving ? "Saving - this closes once the snapshot is saved" : undefined;

  function keys(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && ready) {
      event.preventDefault();
      save(note);
    }
  }

  const style: CSSProperties = place
    ? { left: place.left, top: place.top, width: place.width, maxHeight: place.maxHeight }
    : { left: -9999, top: 0, width: NOTE_WIDTH, visibility: "hidden" };

  return (
    <div ref={box} className="snapshot-note" role="dialog" aria-modal="true" aria-labelledby={titleId} data-snapshot-ui style={style}
      data-cramped={place?.cramped || undefined}>
      <div className="snapshot-note-body">
        <div className="snapshot-note-head">
          <div>
            <span className="snapshot-eyebrow">Snapshot</span>
            <b id={titleId} className="snapshot-note-title">{title}</b>
            {clock}
          </div>
          <button type="button" className="snapshot-close" aria-label="Close" title={waitWords ?? "Close"}
            aria-disabled={saving || undefined} onClick={stop}>
            <CloseIcon />
          </button>
        </div>
        {/* With little room the picture is left out: what was picked shows through beside the note. */}
        <div className="snapshot-preview">{picture}</div>
        <textarea ref={text} className="snapshot-note-text" value={note} placeholder="Add a note (optional)"
          aria-label="Note" rows={3} onChange={(event) => setNote(event.target.value)} onKeyDown={keys} />
        {problem && (
          <p className="snapshot-note-problem" role="alert">
            <span>Your evaluation could not be opened, so the snapshot can't be saved yet. {problem.message}</span>
            <button type="button" className="snapshot-button" onClick={problem.retry}>Try again</button>
          </p>
        )}
        {failure && <p className="snapshot-note-problem is-failed" role="alert">{failure}</p>}
        <div className="snapshot-note-foot">
          <span className="snapshot-note-grow" />
          <button type="button" className="snapshot-button" aria-disabled={saving || undefined} title={waitWords}
            onClick={stop}>Cancel</button>
          <span className="snapshot-later">
            <button type="button" className="snapshot-button is-off" aria-disabled="true" aria-describedby={reasonId}>
              Let little homie write it
            </button>
            <span id={reasonId} role="tooltip" className="snapshot-tip">{LITTLE_HOMIE_LATER}</span>
          </span>
          <button type="button" className="snapshot-button is-primary" aria-disabled={!ready || undefined}
            title={ready ? "Ctrl or Cmd + Enter" : saving ? undefined : problem ? undefined : "Opening your evaluation..."}
            onClick={() => ready && save(note)}>
            {saving ? "Saving..." : "Save to Evaluations"}
          </button>
        </div>
      </div>
    </div>
  );
}
