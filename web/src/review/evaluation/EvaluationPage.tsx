import { CopyLink } from "./CopyLink";
import { noMatch, type SharedMatch } from "./EvaluationShareMatch";
import {
  useEffect, useId, useLayoutEffect, useRef, useState,
  type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type TextareaHTMLAttributes,
} from "react";
import { flushSync } from "react-dom";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import { keepsWorkInTab } from "../../api/client";
import { useRoom } from "../../share/room";
import { evaluationStatusWords } from "../../games/teamLabels";
import { clockLabel } from "../roundClock";
import { LittleHomieFace } from "./LittleHomieFace";
import { caretAfter, mergeText } from "./mergeText";
import {
  blockLimit, characters, textLimit, tooManyBlocks, useConfirmLeave,
  type EvaluationBlock, type EvaluationEditor, type NewBlockKind, type RemovedBlock, type RoundMoment, type SnapshotView,
} from "./useEvaluation";
import "./evaluation.css";

// How long "Block removed" offers Undo, unless the pointer or the keyboard is on it.
const undoTime = 5000;
// How long after their last key someone still shows as writing in a block.
export const writingTime = 10_000;

const blockNames: Record<EvaluationBlock["kind"], string> = {
  heading: "Heading",
  text: "Text",
  snapshot: "Snapshot",
  little_homie: "Little homie's text",
};

const placeholders: Record<EvaluationBlock["kind"], string> = {
  heading: "Heading",
  text: "Write something",
  snapshot: "Add a note",
  little_homie: "Little homie's text",
};

function reducedMotion() {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** What scrolls the page around an element: the panel it is in, or the window on a narrow screen. */
function scrollerOf(element: HTMLElement | null) {
  for (let parent = element?.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if ((overflowY === "auto" || overflowY === "scroll") && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return document.scrollingElement as HTMLElement | null;
}

// How near the top or bottom edge a dragged block scrolls the page, and how far it scrolls each frame at most.
const dragEdge = 48;
const dragSpeed = 18;

/** A text box that grows with its text, so the document reads as a page and not as a form. */
function GrowingText(props: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Where the coach's caret is, and in what text, so a change saved by someone else leaves it in the same words.
  const caret = useRef<{ text: string; at: [number, number] } | null>(null);
  const remember = () => {
    const element = ref.current;
    if (element && document.activeElement === element) {
      caret.current = { text: element.value, at: [element.selectionStart, element.selectionEnd] };
    }
  };
  useLayoutEffect(() => {
    const element = ref.current;
    const last = caret.current;
    if (!element || !last || document.activeElement !== element) return;
    const at = last.at.map(place => caretAfter(last.text, element.value, place)) as [number, number];
    caret.current = { text: element.value, at };
    if (element.selectionStart === at[0] && element.selectionEnd === at[1]) return;
    element.setSelectionRange(at[0], at[1]);
  }, [props.value]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const fit = () => {
      element.style.height = "auto";
      element.style.height = `${element.scrollHeight + 2}px`;
    };
    fit();
    // The display font may still be loading on the first open, and it changes the height of the text.
    void document.fonts?.ready.then(fit);
  }, [props.value]);
  // A narrower or wider page wraps the text onto more or fewer lines. Only a change of width refits it, so the
  // height set here doesn't set it off again.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver !== "function") return;
    let width = element.clientWidth;
    let frame = 0;
    // Refitted on the next frame, so the new height never changes the layout while it is being watched.
    const watcher = new ResizeObserver(() => {
      if (element.clientWidth === width || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        width = element.clientWidth;
        element.style.height = "auto";
        element.style.height = `${element.scrollHeight + 2}px`;
      });
    });
    watcher.observe(element);
    return () => {
      watcher.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <textarea ref={ref} rows={1} {...props}
      onSelect={event => { remember(); props.onSelect?.(event); }}
      onChange={event => { remember(); props.onChange?.(event); }} />
  );
}

const number = new Intl.NumberFormat("en-GB");

/** A text box that says when its text is too long to save, and by how much. */
function LimitedText({ normalizedTitle, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  value: string; normalizedTitle?: string;
}) {
  const id = useId();
  const over = characters(normalizedTitle ?? props.value) - textLimit;
  return (
    <>
      <GrowingText {...props} aria-invalid={over > 0 || undefined} aria-describedby={over > 0 ? id : undefined} />
      {over > 0 && (
        <p id={id} className="evaluation-limit form-error">
          <span>
            {normalizedTitle !== undefined
              ? <>Title unsaved. {number.format(over)} {over === 1 ? "character" : "characters"} over the limit.
                Shorten it or press Esc to keep the previous title.</>
              : <>Too long to save: {number.format(over)} {over === 1 ? "character" : "characters"} over
                the {number.format(textLimit)} a text can hold. Shorten it to save your evaluation.</>}
          </span>
        </p>
      )}
    </>
  );
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M10 4.5v11M4.5 10h11" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** The ways to add, at the end of the document and between two blocks. A snapshot is always added at the end. */
function AddButtons({ add, full, take, before }: {
  add: (kind: NewBlockKind) => void; full: boolean; take?: () => void;
  /** The block they add before, counted from 1. Without it they add at the end. */
  before?: number;
}) {
  const named = (kind: string) => before === undefined ? undefined : `${kind} before block ${before}`;
  return (
    <div className="evaluation-adds" role="group"
      aria-label={before === undefined ? "Add to the evaluation" : `Add before block ${before}`}>
      <button type="button" className="evaluation-add" aria-label={named("Heading")} aria-disabled={full || undefined}
        onClick={() => !full && add("heading")}><PlusIcon />Heading</button>
      <button type="button" className="evaluation-add" aria-label={named("Text")} aria-disabled={full || undefined}
        onClick={() => !full && add("text")}><PlusIcon />Text</button>
      {take && <button type="button" className="evaluation-add" onClick={take}><CameraIcon />Snapshot</button>}
    </div>
  );
}

/** What the review gives the page for snapshots: their pictures, a way back to where each came from, and the camera. */
export interface SnapshotTools {
  picture: (view: SnapshotView) => ReactNode;
  /** What the in-game clock showed at a snapshot's moment, for one that draws a moment. */
  clock?: (view: SnapshotView) => ReactNode;
  open: (view: SnapshotView) => void;
  take: () => void;
}

function CameraIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M2.8 6.6h3.3l1.5-2.2h4.8l1.5 2.2h3.3v9.6H2.8z" fill="none" stroke="currentColor" strokeWidth="1.7"
        strokeLinejoin="round" />
      <circle cx="10" cy="11.2" r="2.9" fill="none" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

function LittleHomieMark() {
  return <span className="evaluation-homie"><LittleHomieFace />Written by little homie</span>;
}

/**
 * The state in a coach's words and the one thing to do with it: Lock in once something is written, or Edit once
 * locked in. The service keeps the states as "In progress" and "Done".
 */
function LockControl({ editor, written }: { editor: EvaluationEditor; written: boolean }) {
  const { status } = editor.evaluation;
  const locked = status === "Done";
  // Nothing is written yet, and the empty page says so itself.
  const words = status === "Not started" ? "" : evaluationStatusWords(status);
  return (
    <>
      {words && <span className="evaluation-state" data-locked={locked || undefined}>{words}</span>}
      {/* One button that changes its words, so the focus stays on it. Locked in elsewhere over this page's changes,
          Unlock and save under the bar is the one way on. */}
      {(locked || written) && editor.canEdit && editor.save.state !== "held" && (
        <button type="button" className={`evaluation-button${locked ? "" : " is-primary"}`}
          onClick={(event) => {
            // Keyboard clicks have detail 0. Ignore the second and subsequent clicks in a pointer sequence.
            if (event.detail <= 1) editor.setStatus(locked ? "In progress" : "Done");
          }}>
          {locked ? "Edit" : "Lock in"}
        </button>
      )}
    </>
  );
}

/**
 * Says nothing on the page while saving goes well: the evaluation saves by itself (D-069). A save that failed or was
 * refused says so in red with its way on, on a line of its own under the bar, and so does a lock from elsewhere that
 * holds this page's changes, or changes that gave way when the coach could only view.
 */
function SaveNote({ editor }: { editor: EvaluationEditor }) {
  // A shared game is kept by the service, also where the coach's own work stays in the tab.
  const shared = useRoom().room !== null;
  const inTab = keepsWorkInTab() && !shared;
  const { state, message } = editor.save;
  if (state === "failed" || state === "refused" || state === "held" || state === "dropped") {
    return (
      <span className="evaluation-saved is-failed" role="alert">
        <span className="form-error">
          <span>{state === "held" || state === "dropped" ? message : `Not saved. ${message}`}</span>
        </span>
        {/* What was refused would be refused again, so only a change of the coach's tries again. */}
        {state === "failed" && <button type="button" onClick={() => editor.flush()}>Try again</button>}
        {state === "held" && editor.canEdit && (
          <button type="button" onClick={() => editor.setStatus("In progress")}>Unlock and save</button>
        )}
      </span>
    );
  }
  // Someone who can only view saves nothing, so nothing is said.
  const text = !editor.canEdit ? "" : state === "waiting" || state === "saving" ? "Saving..."
    : inTab ? "Clears on reload" : state === "saved" ? "Saved" : "Saves as you write";
  // For screen readers only. About says where the work is kept.
  return <span className="sr-only" role="status">{text}</span>;
}

/** Fills the whole review with the page, or puts it back beside the map. */
function FullPageButton({ full, toggle }: { full: boolean; toggle: () => void }) {
  return (
    <button type="button" className="evaluation-icon-button evaluation-full-page" aria-label="Full page" aria-pressed={full}
      title={full ? "Back beside the map (Esc)" : "Full page"} onClick={toggle}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
        strokeLinejoin="round" aria-hidden="true">
        {full
          ? <path d="M8.5 3.5v5h-5M8.5 8.5 3 3M11.5 16.5v-5h5M11.5 11.5 17 17" />
          : <path d="M3.5 8.5v-5h5M3.5 3.5 9 9M16.5 11.5v5h-5M16.5 16.5 11 11" />}
      </svg>
    </button>
  );
}

/** A note written in the note bar: its round and moment, and the way back to them on the Replay. */
function MomentButton({ moment, open }: { moment: RoundMoment; open?: (moment: RoundMoment) => void }) {
  const words = `Round ${moment.round_number}, ${clockLabel(moment.seconds)}`;
  if (!open) return <span className="evaluation-moment">{words}</span>;
  return (
    <button type="button" className="evaluation-moment" title="Watch on the Replay" onClick={() => open(moment)}>
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M5 3v10l8-5z" fill="currentColor" /></svg>
      {words}
    </button>
  );
}

/**
 * A snapshot's title, shown as the title and edited where it stands: Enter or leaving it saves, Esc keeps the title
 * it had, and a title cleared to nothing goes back to the one it had.
 */
function InlineTitle({ title, onSave, locked }: { title: string; onSave: (title: string) => void; locked: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const trimmed = title.trim();
  const shown = trimmed || "Snapshot";
  const tooLong = characters(title) > textLimit;
  const button = useRef<HTMLButtonElement>(null);
  // The key that ended the edit, so the focus goes back to the title for it and not for leaving it with the mouse.
  const finishedByKey = useRef(false);
  const finished = useRef(false);
  // The title when this edit started, so a change someone else saves meanwhile is kept with this one.
  const from = useRef(title);

  useEffect(() => {
    if (draft !== null || !finishedByKey.current) return;
    finishedByKey.current = false;
    button.current?.focus();
  }, [draft]);

  const changed = draft !== null && draft !== trimmed;
  useConfirmLeave(changed);

  // Validate exactly what would be saved, counting Unicode code points like the service.
  // Trimming alone can repair a legacy title. Preserve internal spacing on an untouched edit.
  const next = draft !== null && changed ? draft.replace(/\s+/g, " ").trim() : trimmed;
  function finish(save: boolean, byKey: boolean) {
    if (finished.current || draft === null) return;
    const kept = title === from.current || !changed ? next
      : mergeText(from.current.trim(), next, trimmed).replace(/\s+/g, " ").trim();
    // Keep an invalid draft local. Tab can leave the field and other blocks can still save.
    if (save && characters(kept) > textLimit) return;
    finished.current = true;
    finishedByKey.current = byKey;
    if (save && kept && (kept !== trimmed || tooLong)) onSave(kept);
    setDraft(null);
  }

  if (locked) return <h3 className="evaluation-snapshot-title">{shown}</h3>;
  if (draft === null) {
    return (
      <button ref={button} type="button" className="evaluation-snapshot-title is-editable"
        aria-label={`Edit title of ${shown}`} aria-invalid={tooLong || undefined}
        onClick={() => { finished.current = false; from.current = title; setDraft(trimmed); }}>
        {shown}
        {tooLong && <span className="evaluation-limit"> Shorten this title to save.</span>}
        <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true">
          <path d="M3.5 16.5l.8-3.6L13.6 3.6a1.6 1.6 0 012.3 0l.5.5a1.6 1.6 0 010 2.3L7.1 15.7z M11.8 5.4l2.8 2.8"
            fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      </button>
    );
  }
  return (
    <LimitedText className="evaluation-snapshot-title is-editing" value={draft} normalizedTitle={next} autoFocus
      placeholder="Snapshot"
      aria-label={`Title of ${shown}`} onFocus={event => { if (!changed) event.currentTarget.select(); }}
      onChange={event => setDraft(event.target.value)} onBlur={() => finish(true, false)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") { event.preventDefault(); finish(true, true); }
        // Esc only ends this edit: the page stays open.
        else if (event.key === "Escape") { event.preventDefault(); finish(false, true); }
      }} />
  );
}

interface BlockProps {
  block: EvaluationBlock;
  index: number;
  count: number;
  editor: EvaluationEditor;
  register: (id: string, element: HTMLDivElement | null) => void;
  locked: boolean;
  full: boolean;
  add: (kind: NewBlockKind, before: string) => void;
  move: (id: string, step: -1 | 1, focus: HTMLElement | null) => void;
  remove: (id: string) => void;
  grab: (event: ReactPointerEvent<HTMLButtonElement>, id: string) => void;
  snapshots?: SnapshotTools;
  openMoment?: (moment: RoundMoment) => void;
  beside?: ReactNode;
}

function Block({
  block, index, count, editor, register, locked, full, add, move, remove, grab, snapshots, openMoment, beside,
}: BlockProps) {
  const [editingNote, setEditingNote] = useState(false);
  const snapshotBody = useRef<HTMLDivElement>(null);
  // Add note puts the note's box on screen at once and the cursor in it.
  function addNote() {
    flushSync(() => setEditingNote(true));
    snapshotBody.current?.querySelector<HTMLTextAreaElement>("textarea.is-snapshot")?.focus();
  }
  // Alt with an arrow key moves the block the cursor is in.
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (locked || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    move(block.id, event.key === "ArrowUp" ? -1 : 1, document.activeElement as HTMLElement | null);
  }

  const name = blockNames[block.kind];
  const text = block.kind === "snapshot" ? block.note : block.text;
  const textBox = (
    <LimitedText className={`evaluation-text is-${block.kind}`} value={text} readOnly={locked}
      placeholder={locked ? undefined : placeholders[block.kind]}
      aria-label={block.kind === "snapshot" ? "Note" : name} data-block-text={block.id}
      onFocus={block.kind === "snapshot" ? () => setEditingNote(true) : undefined}
      onBlur={block.kind === "snapshot" ? () => setEditingNote(false) : undefined}
      onChange={event => editor.setText(block.id, event.target.value)} />
  );

  return (
    <div ref={element => register(block.id, element)} className="evaluation-block" data-kind={block.kind}
      data-id={block.id} role="group" aria-label={`${name}, block ${index + 1} of ${count}`} onKeyDown={keys}>
      {!locked && index > 0 && (
        <div className="evaluation-insert">
          <AddButtons add={kind => add(kind, block.id)} full={full} before={index + 1} />
        </div>
      )}
      {!locked && (
        <button type="button" className="evaluation-grip" aria-label="Drag to reorder"
          aria-description="Or press the up and down arrow keys." title="Drag to reorder"
          onPointerDown={event => grab(event, block.id)}
          onKeyDown={event => {
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            move(block.id, event.key === "ArrowUp" ? -1 : 1, event.currentTarget);
          }}>
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            {[3, 7, 11].flatMap(y => [4.5, 9.5].map(x => (
              <circle key={`${x}-${y}`} cx={x} cy={y} r="1.25" fill="currentColor" />
            )))}
          </svg>
        </button>
      )}
      <div className="evaluation-block-body">
        {block.kind === "little_homie" && <p className="evaluation-homie-head"><LittleHomieMark /></p>}
        {block.kind === "text" && block.moment && <MomentButton moment={block.moment} open={openMoment} />}
        {block.kind === "snapshot" ? (
          <div ref={snapshotBody} className="evaluation-snapshot">
            {/* The title heads the picture, as on the board. Clicking it edits it where it stands. */}
            <InlineTitle title={block.title} locked={locked} onSave={title => editor.setSnapshotTitle(block.id, title)} />
            {snapshots && block.view && snapshots.clock?.(block.view)}
            {snapshots && (
              <div className="evaluation-snapshot-picture">
                {/* Saved before the camera kept where it came from: the note is kept, the picture can't be drawn. */}
                {block.view
                  ? snapshots.picture(block.view)
                  : <p className="snapshot-missing">Picture not kept</p>}
              </div>
            )}
            {/* A picture without a note keeps the page quiet: Add note brings the box back. */}
            {(block.note || editingNote || ((!snapshots || !block.view) && !locked)) && textBox}
            {(block.note_by_little_homie || (snapshots && block.view)) && (
              <div className="evaluation-snapshot-foot"
                // Restoring a long title on blur can move the button between press and release.
                // Transfer focus once the click has a target, so the first click still opens the snapshot.
                onMouseDown={event => {
                  if (event.button === 0 && (event.target as Element).closest("button")
                    && document.activeElement?.matches(".evaluation-snapshot-title.is-editing")) event.preventDefault();
                }}
                onClickCapture={event => (event.target as Element).closest("button")?.focus()}>
                {snapshots && block.view && !block.note && !editingNote && !locked && (
                  <button type="button" className="evaluation-edit-title" onClick={addNote}>
                    Add note
                  </button>
                )}
                {block.note_by_little_homie && <LittleHomieMark />}
                {snapshots && block.view && (
                  <button type="button" className="evaluation-open" onClick={() => block.view && snapshots.open(block.view)}
                    aria-label={`Open in review: ${block.title || "Snapshot"}`}>
                    Open in review
                    <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true">
                      <path d="M4 10h11M10.5 5.5L15 10l-4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.8"
                        strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                )}
              </div>
            )}
          </div>
        ) : textBox}
      </div>
      {!locked && (
        <button type="button" className="evaluation-remove" aria-label="Remove" onClick={() => remove(block.id)}>
          <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      )}
      {beside != null && <div className="evaluation-beside">{beside}</div>}
    </div>
  );
}

interface EvaluationPageProps {
  editor: EvaluationEditor;
  /** Fills the title until the coach writes one. It is only saved as the title once the coach edits it. */
  matchTitle: string;
  /** What gives the match away, kept out of a public link. Without it only the whole match title is kept out. */
  match?: SharedMatch;
  /** Snapshots' pictures and ways back into the review. Without them a snapshot shows its title and note. */
  snapshots?: SnapshotTools;
  /** The way from a note to the round and moment it was written at, on the Replay. */
  openMoment?: (moment: RoundMoment) => void;
  /** Whether the page fills the review, and the way to change it. Without `setFull` there is no Full page button. */
  full?: boolean;
  setFull?: (full: boolean) => void;
  /**
   * Told the block someone is writing in as they type in it, and null once they stop: ten seconds after their last key,
   * or as they leave it.
   */
  onWriting?: (blockId: string | null) => void;
  /** Something small to show in the margin beside a block, or nothing. */
  besideBlock?: (blockId: string) => ReactNode;
}

/** The coach's write-up of the game: a plain document beside the map, edited where it stands. */
export function EvaluationPage({
  editor, matchTitle, match, snapshots, openMoment, full = false, setFull, onWriting, besideBlock,
}: EvaluationPageProps) {
  const { evaluation, load } = editor;
  const { blocks } = evaluation;
  const list = useRef<HTMLDivElement>(null);
  const dropLine = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const elements = useRef(new Map<string, HTMLDivElement>());
  // Where each block was on screen before a change of order, so it can slide from there to its new place.
  const before = useRef<Map<string, number> | null>(null);
  // What gets the focus once the change is on screen: a block's text box, or the button that moved it.
  const focusAfter = useRef<{ id: string; tool?: string } | (() => void) | null>(null);
  const blocksFull = blocks.length >= blockLimit;
  // The title shows the match until the coach writes one, as on the board. The match is only ever shown in the box's
  // place, never put in it as text: the box holds just what the coach types, so the saved evaluation can never hold
  // the match (D-036). The public link starts with the saved title only when it does not name the match (D-042). A title
  // the coach clears shows the match quietly.
  const [titleEdited, setTitleEdited] = useState(false);
  const matchShown = !evaluation.title && !titleEdited && Boolean(matchTitle);
  const [removed, setRemoved] = useState<RemovedBlock | null>(null);
  const [undoHeld, setUndoHeld] = useState(false);
  // Puts a block being dragged back where it was, without changing the order.
  const cancelDrag = useRef<(() => void) | null>(null);
  // The blocks' order when the drag started, as their IDs.
  const dragOrder = useRef("");

  useEffect(() => () => cancelDrag.current?.(), []);

  // The block this page is writing in, told to `onWriting` as it changes.
  const writing = useRef<string | null>(null);
  const writingTo = useRef(onWriting);
  const stopWriting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    writingTo.current = onWriting;
  });
  function writingIn(id: string | null) {
    clearTimeout(stopWriting.current);
    if (id !== null) stopWriting.current = setTimeout(() => writingIn(null), writingTime);
    if (id === writing.current) return;
    writing.current = id;
    writingTo.current?.(id);
  }
  const blockOf = (target: EventTarget | null) => target instanceof HTMLTextAreaElement
    ? target.closest<HTMLElement>(".evaluation-block")?.dataset.id ?? null : null;
  useEffect(() => () => {
    clearTimeout(stopWriting.current);
    if (writing.current !== null) writingTo.current?.(null);
  }, []);

  // A removed block that came back by itself, as when someone else wrote in it meanwhile, has nothing to undo.
  if (removed && blocks.some(block => block.id === removed.block.id)) {
    setRemoved(null);
    setUndoHeld(false);
  }

  // Undo stays offered for a while, and for as long as the pointer or the keyboard is on it.
  useEffect(() => {
    if (!removed || undoHeld) return;
    const timer = setTimeout(() => setRemoved(null), undoTime);
    return () => clearTimeout(timer);
  }, [removed, undoHeld]);

  useLayoutEffect(() => {
    const positions = before.current;
    before.current = null;
    if (positions && !reducedMotion()) {
      for (const [id, element] of elements.current) {
        const top = positions.get(id);
        element.style.transition = "none";
        element.style.transform = "";
        if (top === undefined) continue;
        const shift = top - element.getBoundingClientRect().top;
        if (Math.abs(shift) < 1) continue;
        element.style.transform = `translateY(${shift}px)`;
        void element.offsetHeight;
        element.style.transition = "transform .24s cubic-bezier(.2,.7,.2,1)";
        element.style.transform = "";
      }
    }
    const focus = focusAfter.current;
    focusAfter.current = null;
    if (typeof focus === "function") focus();
    else if (focus) {
      const block = elements.current.get(focus.id);
      const target = focus.tool
        ? block?.querySelector<HTMLElement>(`[aria-label="${focus.tool}"]`)
        : block?.querySelector<HTMLElement>("[data-block-text], .evaluation-open");
      target?.focus();
    }
  }, [blocks]);

  function register(id: string, element: HTMLDivElement | null) {
    if (element) elements.current.set(id, element);
    else elements.current.delete(id);
  }

  function rememberPositions() {
    before.current = new Map(Array.from(elements.current, ([id, element]) => [id, element.getBoundingClientRect().top]));
  }

  function add(kind: NewBlockKind, beforeId?: string) {
    rememberPositions();
    const id = editor.add(kind, beforeId);
    if (id === null) before.current = null;
    focusAfter.current = id === null ? null : { id };
  }

  function move(id: string, step: -1 | 1, focused: HTMLElement | null) {
    const from = blocks.findIndex(block => block.id === id);
    const next = from < 0 ? undefined : blocks[from + step];
    if (!next) return;
    rememberPositions();
    // The focus stays where it was: in the text with the cursor where it was, or on the block's control.
    if (focused instanceof HTMLTextAreaElement) {
      const { selectionStart, selectionEnd } = focused;
      focusAfter.current = () => {
        focused.focus();
        focused.setSelectionRange(selectionStart, selectionEnd);
      };
    } else {
      const tool = focused?.getAttribute("aria-label");
      focusAfter.current = { id, tool: tool ?? undefined };
    }
    // Nothing moved, as when it was locked in elsewhere: nothing waits to take the focus at a later change.
    if (!editor.move(id, step < 0 ? { before: next.id } : { after: next.id })) {
      before.current = null;
      focusAfter.current = null;
    }
  }

  function remove(id: string) {
    rememberPositions();
    const gone = editor.remove(id);
    if (!gone) {
      before.current = null;
      return;
    }
    setRemoved(gone);
    // The focus goes to Undo, so one more key press puts the block back.
    focusAfter.current = () => undoButton.current?.focus();
  }

  function undo() {
    if (!removed || blocksFull) return;
    rememberPositions();
    if (editor.restore(removed)) focusAfter.current = { id: removed.block.id };
    else before.current = null;
    setRemoved(null);
    setUndoHeld(false);
  }

  // Drag a block by its handle: it follows the pointer, the others slide out of its way and a line shows where it
  // lands. The order changes once, when the block is let go.
  function grab(event: ReactPointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0) return;
    event.preventDefault();
    const order = blocks.map(block => block.id);
    const items = order.map(key => elements.current.get(key)).filter(element => element !== undefined);
    if (items.length !== order.length) return;
    const from = order.indexOf(id);
    const dragged = items[from];
    // Everything is measured in the list's own coordinates, so a scroll during the drag moves nothing out of place. The
    // blocks are measured where the page lays them out, without the slides, on every move: someone else's words can
    // make a block above longer meanwhile.
    // zero-ok: a pixel offset, for a list that is not on the page
    const listTop = () => list.current?.getBoundingClientRect().top ?? 0;
    const measure = () => items.map(({ offsetTop: top, offsetHeight: height }) => ({ top, bottom: top + height, height }));
    const start = measure()[from];
    const startY = event.clientY - listTop();
    let pointerY = event.clientY;
    let to = from;
    dragged.classList.add("is-dragging");
    document.body.style.cursor = "grabbing";

    const follow = () => {
      const rects = measure();
      const { height } = rects[from];
      // Where it is held, from where it was picked up, whatever moved it in the page since.
      const top = start.top + pointerY - listTop() - startY;
      const shift = top - rects[from].top;
      const centre = top + height / 2;
      dragged.style.transition = "none";
      dragged.style.transform = `translateY(${shift}px)`;
      to = rects.filter((rect, index) => index !== from && centre > rect.top + rect.height / 2).length;
      items.forEach((element, index) => {
        if (index === from) return;
        const by = from < to && index > from && index <= to ? -height
          : from > to && index >= to && index < from ? height : 0;
        element.style.transition = "transform .18s ease-out";
        element.style.transform = by ? `translateY(${by}px)` : "";
      });
      const line = dropLine.current;
      if (!line) return;
      if (to === from) {
        line.classList.remove("is-shown");
        return;
      }
      const land = to < from ? rects[to].top : rects[to].bottom - height;
      line.style.top = `${Math.round(land + 8)}px`;
      line.classList.add("is-shown");
    };
    // Held near the top or bottom edge, the block scrolls the page, faster the nearer it is.
    const scroller = scrollerOf(list.current);
    let frame = 0;
    const scrollAtEdge = () => {
      frame = 0;
      if (!scroller) return;
      const whole = scroller === document.scrollingElement;
      const bounds = whole ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      // Under the page's top bar, which stays in view over the panel.
      // zero-ok: a pixel position, for a page without its top bar
      const bar = list.current?.closest(".evaluation-page")?.querySelector(".evaluation-top")?.getBoundingClientRect().bottom ?? 0;
      const top = Math.max(bounds.top, bar);
      const bottom = Math.min(bounds.bottom, window.innerHeight);
      const edge = Math.min(dragEdge, (bottom - top) / 2);
      if (edge <= 0) return;
      const depth = Math.max(-edge, Math.min(edge,
        pointerY > bottom - edge ? pointerY - (bottom - edge) : pointerY < top + edge ? pointerY - (top + edge) : 0));
      if (!depth) return;
      const before = scroller.scrollTop;
      scroller.scrollBy({ top: dragSpeed * depth / edge, behavior: "instant" });
      if (scroller.scrollTop === before) return;
      follow();
      frame = requestAnimationFrame(scrollAtEdge);
    };
    const pointerMoved = (moveEvent: PointerEvent) => {
      pointerY = moveEvent.clientY;
      follow();
      if (!frame) frame = requestAnimationFrame(scrollAtEdge);
    };

    // A block that grows or shrinks while this one is held, as when someone else types in it.
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => follow());
    items.forEach(element => resized?.observe(element));

    const end = (keep: boolean) => {
      cancelDrag.current = null;
      resized?.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", pointerMoved);
      document.removeEventListener("scroll", follow, true);
      document.removeEventListener("pointerup", drop);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("keydown", escape, true);
      document.body.style.cursor = "";
      dropLine.current?.classList.remove("is-shown");
      // Measured before the transforms go, so each block slides from where it was shown to its new place.
      if (keep && to !== from) rememberPositions();
      for (const element of items) {
        element.style.transition = "none";
        element.style.transform = "";
      }
      dragged.classList.remove("is-dragging");
      // Dropped next to the block it was shown next to, found by its ID.
      if (keep && to !== from) editor.move(id, to < from ? { before: order[to] } : { after: order[to] });
    };
    const drop = () => end(true);
    const cancel = () => end(false);
    // Esc puts the block back where it was.
    const escape = (keyEvent: globalThis.KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      cancel();
    };

    cancelDrag.current?.();
    cancelDrag.current = cancel;
    dragOrder.current = order.join("\n");
    document.addEventListener("pointermove", pointerMoved);
    document.addEventListener("scroll", follow, true);
    document.addEventListener("pointerup", drop);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("keydown", escape, true);
  }

  // Nothing changes in an evaluation that is locked in, or for someone who can only view it.
  const locked = evaluation.status === "Done" || !editor.canEdit;

  // Someone else locks it in, or changes the order, while a block is held: it goes back where it was, as the places it
  // was measured against have changed.
  useEffect(() => {
    if (locked || blocks.map(block => block.id).join("\n") !== dragOrder.current) cancelDrag.current?.();
  }, [blocks, locked]);
  // Nothing written yet: there is nothing to lock in.
  const written = Boolean(evaluation.title.trim())
    || blocks.some(block => block.kind === "snapshot" || block.text.trim());

  return (
    <section className="evaluation-page" aria-label="Evaluation" data-locked={locked || undefined}
      onInput={event => writingIn(blockOf(event.target))}
      onBlur={event => {
        // Leaving the block they were writing in, they stop writing. The caret merely resting in one says nothing.
        if (writing.current !== null && blockOf(event.target) === writing.current
          && blockOf(event.relatedTarget) !== writing.current) writingIn(null);
      }}>
      <div className="evaluation-top">
        {setFull && <FullPageButton full={full} toggle={() => setFull(!full)} />}
        {load.state === "ready" && <>
          <SaveNote editor={editor} />
          <div className="evaluation-top-end">
            {editor.canEdit && <CopyLink evaluation={evaluation} match={match ?? { ...noMatch, title: matchTitle }} />}
            <LockControl editor={editor} written={written} />
          </div>
        </>}
      </div>
      <div className="evaluation-scroll">
        {load.state === "loading" && <LoadingPlaceholder label="Loading your evaluation..." variant="document" />}
        {load.state === "failed" && (
          <div className="evaluation-message" role="alert">
            <div className="form-error">
              <div><b>Your evaluation didn't open</b><p>{load.message}</p></div>
            </div>
            <button type="button" className="evaluation-button" onClick={editor.retryLoad}>Try again</button>
          </div>
        )}
        {load.state === "ready" && (
          <>
            <LimitedText className="evaluation-text is-title" value={evaluation.title} aria-label="Title"
              readOnly={locked} placeholder={matchTitle} data-match-shown={matchShown || undefined}
              aria-description={matchShown ? "Shows the match until you type your own title." : undefined}
              onChange={event => {
                setTitleEdited(true);
                editor.setTitle(event.target.value);
              }} />
            {blocks.length === 0 && (
              <p className="evaluation-empty">
                {locked ? "Nothing written" : "Nothing here yet"}
              </p>
            )}
            <div ref={list} className="evaluation-blocks">
              {blocks.map((block, index) => (
                <Block key={block.id} block={block} index={index} count={blocks.length} editor={editor}
                  register={register} locked={locked} full={blocksFull} add={add} move={move} remove={remove} grab={grab}
                  snapshots={snapshots} openMoment={openMoment} beside={besideBlock?.(block.id)} />
              ))}
              <div ref={dropLine} className="evaluation-drop" />
            </div>
            {!locked && (
              <div className="evaluation-end">
                <AddButtons add={kind => add(kind)} full={blocksFull} take={snapshots?.take} />
                {blocksFull && (
                  <p className="evaluation-full form-error">
                    {blocks.length > blockLimit ? tooManyBlocks(blocks.length - blockLimit)
                      : `Full: ${number.format(blockLimit)} blocks`}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
      {/* Nothing changes in an evaluation that is locked in. */}
      {removed && !locked && (
        <div className="evaluation-undo" role="status" onPointerEnter={() => setUndoHeld(true)}
          onPointerLeave={() => setUndoHeld(false)} onFocus={() => setUndoHeld(true)}
          onBlur={() => setUndoHeld(false)}>
          {/* Putting the block back would go over the limit, so Undo waits until there is room. */}
          <span>Block removed</span>
          <button ref={undoButton} type="button" aria-disabled={blocksFull || undefined} onClick={undo}
            title={blocksFull ? "Remove another block to put it back" : undefined}>Undo</button>
        </div>
      )}
    </section>
  );
}
