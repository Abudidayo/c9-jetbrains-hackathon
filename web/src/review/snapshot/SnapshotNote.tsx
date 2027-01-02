import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { ApiError } from "../../api/client";
import type { components } from "../../api/schema";
import { characters, textLimit, useConfirmLeave } from "../evaluation/useEvaluation";
import { NOTE_WIDTH, placeNote, type NotePlace, type Rect } from "./snapshotView";
import { useFocusTrap } from "./useFocusTrap";

interface SnapshotNoteProps {
  title: string;
  /** What the in-game clock showed at the snapshot's moment, under the title, for a snapshot that draws one. */
  clock?: ReactNode;
  /** The snapshot's picture, drawn from the match data. */
  picture: ReactNode;
  /** Where what was picked is on screen now. The note sits beside it, and over it only when there is no room beside it. */
  pick: () => Rect;
  /** The side the note tries first. */
  prefer: "left" | "right";
  /** The part of the screen the note stays inside. */
  bounds: () => Rect;
  /** The evaluation is read and can take the snapshot. */
  canSave: boolean;
  /** Saving to a locked evaluation asks the coach to unlock it in the same save. */
  locked?: boolean;
  /** The evaluation could not be read, so nothing can be saved to it yet. */
  problem: { message: string; retry: () => void } | null;
  /** The snapshot is on its way to the evaluation. It can't be cancelled then: the service may already have it. */
  saving: boolean;
  /** Why the last try to save did not work, in plain words. The note stays open with its text. */
  failure: string | null;
  /** `byLittleHomie` is true when the note is little homie's, also after the coach changed it. */
  save: (note: string, byLittleHomie: boolean) => void;
  cancel: () => void;
  /** Asks little homie for a note on this snapshot. Left out where little homie can't write, as on the hosted site. */
  write?: (signal: AbortSignal) => Promise<components["schemas"]["SnapshotNote"]>;
  /** The note as it was when the coach left it, and what little homie had put in it. */
  kept?: { note: string; written: string[] };
  /** Told each change to the note, so it can be kept when the coach leaves the review. */
  onNote?: (note: string, written: string[]) => void;
}

/** Why little homie's button is off where it can't write notes. */
export const LITTLE_HOMIE_LATER = "Little homie can't write notes yet. Write your own, or leave it empty.";
const NOT_WRITTEN = "Little homie couldn't write a note. Try again, or write your own.";

/** Little homie's note takes the place of its last one, or goes after what the coach typed, on a new line. */
function withNote(typed: string, last: string | undefined, written: string) {
  if (last && typed.includes(last)) return typed.replace(last, () => written);
  if (!typed.trim()) return written;
  return `${typed}${typed.endsWith("\n") ? "" : "\n"}${written}`;
}

const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);

/**
 * Whether the box still holds nine words in a row of little homie's note, or all of a shorter one. Fewer can be just a
 * place and a time, such as "in Defender Side Spawn before the plant in", in the coach's own words.
 */
function holdsNote(box: string, written: string) {
  const words = wordsOf(written);
  const text = ` ${wordsOf(box).join(" ")} `;
  const run = Math.min(9, words.length);
  return run > 0 && words.some((_, at) => at + run <= words.length && text.includes(` ${words.slice(at, at + run).join(" ")} `));
}

/** Whether a line of the note field shows between the top of the note and its buttons. */
function inSight(field: HTMLTextAreaElement | null) {
  const box = field?.closest(".snapshot-note")?.getBoundingClientRect();
  const foot = field?.nextElementSibling?.getBoundingClientRect();
  if (!field || !box || !foot) return true;
  const { top, bottom } = field.getBoundingClientRect();
  return Math.min(bottom, foot.top) - Math.max(top, box.top) >= 24;
}

function CloseIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The note for a snapshot: its title, its picture, a note, and Cancel, Let little homie write it, and Save to
 * Evaluation, in that order. It opens beside what was picked. Escape cancels; Ctrl or Cmd with Enter saves. The
 * keyboard stays in the note until it closes. While it is saving it can't be cancelled, and says so. While little homie
 * writes, the coach can go on typing, save or cancel, and closing the note drops what little homie was writing.
 */
export function SnapshotNote({
  title, clock, picture, pick, prefer, bounds, canSave, locked, problem, saving, failure, save, cancel, write, kept,
  onNote,
}: SnapshotNoteProps) {
  const [note, setNote] = useState(kept?.note ?? "");
  useConfirmLeave(note !== "");
  // What little homie put in the box, the last one first. The note is little homie's while the box holds some of it.
  const [written, setWritten] = useState<string[]>(kept?.written ?? []);
  const noteChanged = useEffectEvent(() => onNote?.(note, written));
  useEffect(() => noteChanged(), [note, written]);
  const byLittleHomie = written.some((text) => holdsNote(note, text));
  const [writing, setWriting] = useState(false);
  // Why little homie wrote nothing, in plain words.
  const [notWritten, setNotWritten] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const [place, setPlace] = useState<NotePlace | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const reasonId = useId();
  const failureId = useId();
  const latest = useRef({ pick, prefer, bounds, cancel, saving });
  useLayoutEffect(() => {
    latest.current = { pick, prefer, bounds, cancel, saving };
  });
  useFocusTrap(box);

  // The field stays in sight while it has the focus, also when the picture over it loads and grows. A coach who scrolled
  // up to look at the picture is left there.
  const showing = useRef(true);
  const keepInSight = () => {
    const field = text.current;
    if (field && showing.current && field === document.activeElement) field.scrollIntoView?.({ block: "nearest" });
  };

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
    let frame = 0;
    let fieldHeight = text.current?.offsetHeight;
    const afterResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        fit();
        // While the field grows with its text, the browser keeps the line being typed in sight.
        const height = text.current?.offsetHeight;
        if (height === fieldHeight) keepInSight();
        fieldHeight = height;
      });
    };
    const content = element.firstElementChild;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(afterResize);
    if (content) observer?.observe(content);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", afterResize);
    viewport?.addEventListener("scroll", afterResize);
    window.addEventListener("resize", fit);
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame);
      viewport?.removeEventListener("resize", afterResize);
      viewport?.removeEventListener("scroll", afterResize);
      window.removeEventListener("resize", fit);
    };
  }, []);

  // The note takes the focus once it is in its place: a note still out of sight can't take it.
  const placed = place !== null;
  useEffect(() => {
    if (!placed || saving) return;
    text.current?.focus({ preventScroll: true });
    keepInSight();
  }, [placed, saving]);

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

  // Closing the note, any way it closes, stops waiting for little homie. The service still finishes what it started.
  useEffect(() => () => request.current?.abort(), []);

  // The note grows with its text, from three lines.
  useLayoutEffect(() => {
    const element = text.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [note]);

  const ready = canSave && !saving;
  const noteTooLong = Boolean(failure && characters(note) > textLimit);
  const stop = () => !saving && cancel();
  const waitWords = saving ? "Saving - this closes once the snapshot is saved" : undefined;

  async function letLittleHomieWrite() {
    if (!write || writing || saving) return;
    const { signal } = request.current = new AbortController();
    setWriting(true);
    setNotWritten(null);
    try {
      const { text, reason } = await write(signal);
      if (signal.aborted) return;
      if (text) {
        setNote((typed) => withNote(typed, written[0], text));
        setWritten([text, ...written]);
      } else {
        setNotWritten(reason ?? NOT_WRITTEN);
      }
    } catch (error) {
      if (signal.aborted) return;
      setNotWritten(error instanceof ApiError ? error.message : NOT_WRITTEN);
    }
    setWriting(false);
  }

  // What is saved is what is in the box now, so a note still being written is no longer wanted.
  function saveNow() {
    request.current?.abort();
    setWriting(false);
    save(note, byLittleHomie);
  }

  function keys(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && ready) {
      event.preventDefault();
      saveNow();
    }
  }

  const style: CSSProperties = place
    ? { left: place.left, top: place.top, width: place.width, maxHeight: place.maxHeight }
    : { left: -9999, top: 0, width: NOTE_WIDTH, visibility: "hidden" };

  return (
    <div ref={box} className="snapshot-note" role="dialog" aria-modal="true" aria-labelledby={titleId} data-snapshot-ui style={style}
      data-cramped={place?.cramped || undefined} onScroll={() => { showing.current = inSight(text.current); }}>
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
          aria-label="Note" rows={3} readOnly={saving} aria-invalid={noteTooLong || undefined}
          aria-describedby={noteTooLong ? failureId : undefined}
          onChange={(event) => setNote(event.target.value)} onKeyDown={keys} />
        <div className="snapshot-note-foot">
          {problem && (
            <p className="snapshot-note-problem" role="alert">
              <span className="form-error" title={problem.message}>Evaluation didn't open</span>
              <button type="button" className="snapshot-button" onClick={problem.retry}>Try again</button>
            </p>
          )}
          {notWritten && <p className="snapshot-note-problem form-error" role="alert">{notWritten}</p>}
          {failure && <p id={failureId} className="snapshot-note-problem form-error" role="alert">{failure}</p>}
          <button type="button" className="snapshot-button" aria-disabled={saving || undefined} title={waitWords}
            onClick={stop}>Cancel</button>
          {write ? (
            <button type="button" className="snapshot-button" data-writing={writing || undefined}
              aria-disabled={writing || saving || undefined} title={waitWords} onClick={letLittleHomieWrite}>
              {writing ? "Little homie is writing..." : "Let little homie write it"}
            </button>
          ) : (
            <span className="snapshot-later">
              <button type="button" className="snapshot-button is-off" aria-disabled="true" aria-describedby={reasonId}>
                Let little homie write it
              </button>
              <span id={reasonId} role="tooltip" className="snapshot-tip">{LITTLE_HOMIE_LATER}</span>
            </span>
          )}
          <span className="sr-only" role="status">
            {writing ? "Little homie is writing" : byLittleHomie ? "Little homie's note is in the box" : ""}
          </span>
          <button type="button" className="snapshot-button is-primary" aria-disabled={!ready || undefined}
            title={ready ? "Ctrl or Cmd + Enter" : saving ? undefined : problem ? undefined : "Opening your evaluation..."}
            onClick={() => ready && saveNow()}>
            {saving ? "Saving..." : locked ? "Unlock and save" : "Save to Evaluation"}
          </button>
        </div>
      </div>
    </div>
  );
}
