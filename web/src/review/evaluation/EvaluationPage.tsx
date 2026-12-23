import { EvaluationShare } from "./EvaluationShare";
import { noMatch, type SharedMatch } from "./EvaluationShareMatch";
import {
  useEffect, useId, useLayoutEffect, useRef, useState,
  type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type TextareaHTMLAttributes,
} from "react";
import { flushSync } from "react-dom";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import { keepsWorkInTab } from "../../api/client";
import { LittleHomieFace } from "./LittleHomieFace";
import {
  blockLimit, characters, evaluationStatuses, textLimit, tooManyBlocks,
  type EvaluationBlock, type EvaluationEditor, type EvaluationStatus, type NewBlockKind, type RemovedBlock, type SnapshotView,
} from "./useEvaluation";
import "./evaluation.css";

// How long "Block removed" offers Undo, unless the pointer or the keyboard is on it.
const undoTime = 5000;

const blockNames: Record<EvaluationBlock["kind"], string> = {
  heading: "Heading",
  text: "Body text",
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

/** A text box that grows with its text, so the document reads as a page and not as a form. */
function GrowingText(props: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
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
    const watcher = new ResizeObserver(() => {
      if (element.clientWidth === width) return;
      width = element.clientWidth;
      element.style.height = "auto";
      element.style.height = `${element.scrollHeight + 2}px`;
    });
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  return <textarea ref={ref} rows={1} {...props} />;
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
        <p id={id} className="evaluation-limit">
          {normalizedTitle !== undefined
            ? <>Title unsaved. {number.format(over)} {over === 1 ? "character" : "characters"} over the limit.
              Shorten it or press Esc to keep the previous title.</>
            : <>Too long to save: {number.format(over)} {over === 1 ? "character" : "characters"} over
              the {number.format(textLimit)} a text can hold. Shorten it to save your evaluation.</>}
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

function AddButtons({ add, full }: { add: (kind: NewBlockKind) => void; full: boolean }) {
  return (
    <>
      <button type="button" className="evaluation-add" aria-disabled={full || undefined}
        onClick={() => !full && add("heading")}><PlusIcon />Heading</button>
      <button type="button" className="evaluation-add" aria-disabled={full || undefined}
        onClick={() => !full && add("text")}><PlusIcon />Body text</button>
    </>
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
    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M2.8 6.6h3.3l1.5-2.2h4.8l1.5 2.2h3.3v9.6H2.8z" fill="none" stroke="currentColor" strokeWidth="1.7"
        strokeLinejoin="round" />
      <circle cx="10" cy="11.2" r="2.9" fill="none" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

function LittleHomieMark() {
  return <span className="evaluation-homie"><LittleHomieFace />Written by little homie</span>;
}

function StatusIcon({ status }: { status: EvaluationStatus }) {
  return (
    <svg className="evaluation-status-icon" data-status={status} width="16" height="16" viewBox="0 0 16 16"
      aria-hidden="true" fill="none">
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5"
        fill={status === "Done" ? "currentColor" : "none"} />
      {status === "In progress" && <path d="M8 3.75a4.25 4.25 0 0 1 0 8.5z" fill="currentColor" />}
      {status === "Done" && (
        <path d="m5.1 8 2 2 4-4" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

function StatusControl({ editor }: { editor: EvaluationEditor }) {
  const { status } = editor.evaluation;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (open) menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }, [open]);

  function dismiss() {
    setOpen(false);
    trigger.current?.focus();
  }

  function keys(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = evaluationStatuses.length;
    let next: number;
    switch (event.key) {
      case "Escape": event.preventDefault(); dismiss(); return;
      case "ArrowUp": next = (index + count - 1) % count; break;
      case "ArrowDown": next = (index + 1) % count; break;
      case "Home": next = 0; break;
      case "End": next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    menu.current?.querySelectorAll("button")[next].focus();
  }

  return (
    <div className="evaluation-status" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <span className="evaluation-status-label" aria-hidden="true">Status</span>
      <button type="button" ref={trigger} aria-label={`Status: ${status}`} aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}
        onKeyDown={event => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}>
        <StatusIcon status={status} />
        {status}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open && (
        <div id={id} className="evaluation-status-menu" ref={menu} role="menu" aria-label="Status">
          {evaluationStatuses.map((name, index) => (
            <button key={name} type="button" role="menuitemradio" aria-checked={status === name} tabIndex={-1}
              onClick={() => { editor.setStatus(name); dismiss(); }} onKeyDown={event => keys(event, index)}>
              <StatusIcon status={name} />
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SaveNote({ editor }: { editor: EvaluationEditor }) {
  const { state, message } = editor.save;
  if (state === "failed" || state === "refused") {
    return (
      <span className="evaluation-saved is-failed" role="alert">
        <span title={message ?? undefined}>Not saved. {message}</span>
        {/* What was refused would be refused again, so only a change of the coach's tries again. */}
        {state === "failed" && <button type="button" onClick={editor.flush}>Try again</button>}
      </span>
    );
  }
  const text = state === "waiting" || state === "saving" ? "Saving..."
    : keepsWorkInTab() ? "Kept in this tab only. Reloading the page clears it."
      : state === "saved" ? "Saved on this machine" : "Saves on this machine as you write";
  return <span className="evaluation-saved" role="status">{text}</span>;
}

/**
 * A snapshot's title, shown as the title and edited where it stands: Enter or leaving it saves, Esc keeps the title
 * it had, and a title cleared to nothing goes back to the one it had.
 */
function InlineTitle({ title, onSave }: { title: string; onSave: (title: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const trimmed = title.trim();
  const shown = trimmed || "Snapshot";
  const tooLong = characters(title) > textLimit;
  const button = useRef<HTMLButtonElement>(null);
  // The key that ended the edit, so the focus goes back to the title for it and not for leaving it with the mouse.
  const finishedByKey = useRef(false);
  const finished = useRef(false);

  useEffect(() => {
    if (draft !== null || !finishedByKey.current) return;
    finishedByKey.current = false;
    button.current?.focus();
  }, [draft]);

  const changed = draft !== null && draft !== trimmed;
  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed]);

  // Validate exactly what would be saved, counting Unicode code points like the service.
  // Trimming alone can repair a legacy title. Preserve internal spacing on an untouched edit.
  const next = draft !== null && changed ? draft.replace(/\s+/g, " ").trim() : trimmed;
  function finish(save: boolean, byKey: boolean) {
    if (finished.current || draft === null) return;
    // Keep an invalid draft local. Tab can leave the field and other blocks can still save.
    if (save && characters(next) > textLimit) return;
    finished.current = true;
    finishedByKey.current = byKey;
    if (save && next && (next !== trimmed || tooLong)) onSave(next);
    setDraft(null);
  }

  if (draft === null) {
    return (
      <button ref={button} type="button" className="evaluation-snapshot-title is-editable"
        aria-label={`Edit title of ${shown}`} aria-invalid={tooLong || undefined}
        onClick={() => { finished.current = false; setDraft(trimmed); }}>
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
  addAt: (kind: NewBlockKind, index: number) => void;
  move: (id: string, step: -1 | 1, focus: HTMLElement | null) => void;
  remove: (id: string) => void;
  grab: (event: ReactPointerEvent<HTMLButtonElement>, id: string) => void;
  snapshots?: SnapshotTools;
}

function Block({ block, index, count, editor, register, addAt, move, remove, grab, snapshots }: BlockProps) {
  const [editingNote, setEditingNote] = useState(false);
  const snapshotBody = useRef<HTMLDivElement>(null);
  // Add note puts the note's box on screen at once and the cursor in it.
  function addNote() {
    flushSync(() => setEditingNote(true));
    snapshotBody.current?.querySelector<HTMLTextAreaElement>("textarea.is-snapshot")?.focus();
  }
  const first = index === 0;
  const last = index === count - 1;

  // Alt with an arrow key moves the block the cursor is in, the way the arrow buttons do.
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    move(block.id, event.key === "ArrowUp" ? -1 : 1, document.activeElement as HTMLElement | null);
  }

  const name = blockNames[block.kind];
  const text = block.kind === "snapshot" ? block.note : block.text;
  const full = count >= blockLimit;
  const textBox = (
    <LimitedText className={`evaluation-text is-${block.kind}`} value={text} placeholder={placeholders[block.kind]}
      aria-label={block.kind === "snapshot" ? "Note" : name} data-block-text={block.id}
      onFocus={block.kind === "snapshot" ? () => setEditingNote(true) : undefined}
      onBlur={block.kind === "snapshot" ? () => setEditingNote(false) : undefined}
      onChange={event => editor.setText(block.id, event.target.value)} />
  );

  return (
    <div ref={element => register(block.id, element)} className="evaluation-block" data-kind={block.kind}
      data-id={block.id} role="group" aria-label={`${name}, block ${index + 1} of ${count}`} onKeyDown={keys}>
      {!first && (
        <div className="evaluation-insert">
          <AddButtons add={kind => addAt(kind, index)} full={full} />
        </div>
      )}
      <div className="evaluation-block-body">
        <button type="button" className="evaluation-grip" tabIndex={-1} aria-label="Drag to reorder"
          onPointerDown={event => grab(event, block.id)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            {[3.5, 8, 12.5].flatMap(y => [5.5, 10.5].map(x => (
              <circle key={`${x}-${y}`} cx={x} cy={y} r="1.4" fill="currentColor" />
            )))}
          </svg>
        </button>
        <div className="evaluation-tools">
          <button type="button" className="evaluation-tool" aria-label="Move up" aria-disabled={first}
            onClick={event => !first && move(block.id, -1, event.currentTarget)}>
            <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M10 15.5v-11M5.5 9L10 4.5 14.5 9" fill="none" stroke="currentColor" strokeWidth="1.8"
                strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button type="button" className="evaluation-tool" aria-label="Move down" aria-disabled={last}
            onClick={event => !last && move(block.id, 1, event.currentTarget)}>
            <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M10 4.5v11M5.5 11L10 15.5 14.5 11" fill="none" stroke="currentColor" strokeWidth="1.8"
                strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button type="button" className="evaluation-tool is-remove" aria-label="Remove" onClick={() => remove(block.id)}>
            <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4 6h12M8 6V4h4v2M6 6l1 11h6l1-11" fill="none" stroke="currentColor" strokeWidth="1.7"
                strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        {block.kind === "little_homie" && <p className="evaluation-homie-head"><LittleHomieMark /></p>}
        {block.kind === "snapshot" ? (
          <div ref={snapshotBody} className="evaluation-snapshot">
            {/* The title heads the picture, as on the board. Clicking it edits it where it stands. */}
            <InlineTitle title={block.title} onSave={title => editor.setSnapshotTitle(block.id, title)} />
            {snapshots && block.view && snapshots.clock?.(block.view)}
            {snapshots && (
              <div className="evaluation-snapshot-picture">
                {/* Saved before the camera kept where it came from: the note is kept, the picture can't be drawn. */}
                {block.view
                  ? snapshots.picture(block.view)
                  : <p className="snapshot-missing">The picture was not kept with this snapshot.</p>}
              </div>
            )}
            {/* A picture without a note keeps the page quiet: Add note brings the box back. */}
            {(block.note || editingNote || !snapshots || !block.view) && textBox}
            {(block.note_by_little_homie || (snapshots && block.view)) && (
              <div className="evaluation-snapshot-foot"
                // Restoring a long title on blur can move the button between press and release.
                // Transfer focus once the click has a target, so the first click still opens the snapshot.
                onMouseDown={event => {
                  if (event.button === 0 && (event.target as Element).closest("button")
                    && document.activeElement?.matches(".evaluation-snapshot-title.is-editing")) event.preventDefault();
                }}
                onClickCapture={event => (event.target as Element).closest("button")?.focus()}>
                {snapshots && block.view && !block.note && !editingNote && (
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
    </div>
  );
}

interface EvaluationPageProps {
  editor: EvaluationEditor;
  /** Fills the title until the coach writes one. It is only saved as the title once the coach edits it. */
  matchTitle: string;
  /** What gives the match away, kept out of a public link. Without it only the whole match title is kept out. */
  match?: SharedMatch;
  closing: boolean;
  close: () => void;
  /** Snapshots' pictures and ways back into the review. Without them a snapshot shows its title and note. */
  snapshots?: SnapshotTools;
}

/** The coach's write-up of the game: a page that slides in under the review tabs, over the review. */
export function EvaluationPage({ editor, matchTitle, match, closing, close, snapshots }: EvaluationPageProps) {
  const { evaluation, load } = editor;
  const { blocks } = evaluation;
  const page = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const dropLine = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const elements = useRef(new Map<string, HTMLDivElement>());
  // Where each block was on screen before a change of order, so it can slide from there to its new place.
  const before = useRef<Map<string, number> | null>(null);
  // What gets the focus once the change is on screen: a block's text box, or the button that moved it.
  const focusAfter = useRef<{ id: string; tool?: string } | (() => void) | null>(null);
  const full = blocks.length >= blockLimit;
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

  useEffect(() => {
    page.current?.focus({ preventScroll: true });
  }, []);

  // Esc closes the page wherever the focus is while it is open, such as on the Evaluations button. A control that
  // uses Esc itself marks the key as handled, and the page stays.
  const closeLatest = useRef(close);
  useLayoutEffect(() => { closeLatest.current = close; });
  useEffect(() => {
    const keys = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      // During a drag, Esc cancels the drag and the page stays.
      if (cancelDrag.current) cancelDrag.current();
      else closeLatest.current();
    };
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, []);

  // Closing the page cancels a drag, so letting go after it has closed changes nothing.
  useEffect(() => {
    if (closing) cancelDrag.current?.();
  }, [closing]);
  useEffect(() => () => cancelDrag.current?.(), []);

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

  function addAt(kind: NewBlockKind, index: number) {
    rememberPositions();
    const id = editor.add(kind, index);
    focusAfter.current = id === null ? null : { id };
  }

  function move(id: string, step: -1 | 1, focused: HTMLElement | null) {
    const from = blocks.findIndex(block => block.id === id);
    const to = from + step;
    if (from < 0 || to < 0 || to >= blocks.length) return;
    rememberPositions();
    // The focus stays where it was: on the arrow button, or in the text with the cursor where it was.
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
    editor.moveTo(from, to);
  }

  function remove(id: string) {
    rememberPositions();
    const gone = editor.remove(id);
    if (!gone) return;
    setRemoved(gone);
    // The focus goes to Undo, so one more key press puts the block back.
    focusAfter.current = () => undoButton.current?.focus();
  }

  function undo() {
    if (!removed || full) return;
    rememberPositions();
    editor.restore(removed);
    focusAfter.current = { id: removed.block.id };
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
    const rects = items.map(element => element.getBoundingClientRect());
    const height = rects[from].height;
    const startY = event.clientY;
    let to = from;
    dragged.classList.add("is-dragging");
    document.body.style.cursor = "grabbing";

    const follow = (moveEvent: PointerEvent) => {
      const shift = moveEvent.clientY - startY;
      const centre = rects[from].top + rects[from].height / 2 + shift;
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
      const box = list.current;
      if (!line || !box) return;
      if (to === from) {
        line.classList.remove("is-shown");
        return;
      }
      const land = to < from ? rects[to].top : rects[to].bottom - height;
      line.style.top = `${Math.round(land - box.getBoundingClientRect().top + 8)}px`;
      line.classList.add("is-shown");
    };

    const end = (keep: boolean) => {
      cancelDrag.current = null;
      document.removeEventListener("pointermove", follow);
      document.removeEventListener("pointerup", drop);
      document.removeEventListener("pointercancel", cancel);
      document.body.style.cursor = "";
      dropLine.current?.classList.remove("is-shown");
      // Measured before the transforms go, so each block slides from where it was shown to its new place.
      if (keep) rememberPositions();
      for (const element of items) {
        element.style.transition = "none";
        element.style.transform = "";
      }
      dragged.classList.remove("is-dragging");
      if (keep) editor.moveTo(from, to);
    };
    const drop = () => end(true);
    const cancel = () => end(false);

    cancelDrag.current?.();
    cancelDrag.current = cancel;
    document.addEventListener("pointermove", follow);
    document.addEventListener("pointerup", drop);
    document.addEventListener("pointercancel", cancel);
  }

  const blockCount = `${blocks.length} ${blocks.length === 1 ? "block" : "blocks"}`;

  return (
    <>
      <div className={`evaluation-scrim${closing ? " is-closing" : ""}`} onClick={close} aria-hidden="true" />
      <section ref={page} className={`evaluation-page${closing ? " is-closing" : ""}`} role="dialog"
        aria-label="Evaluations" tabIndex={-1}>
        {/* As on the board: the status, then Copy link and Close, at the right of the bar. */}
        <div className="evaluation-top">
          {load.state === "ready" && <StatusControl editor={editor} />}
          {load.state === "ready" && <EvaluationShare evaluation={evaluation}
            match={match ?? { ...noMatch, title: matchTitle }} />}
          <button type="button" className="evaluation-button evaluation-close" onClick={close}>
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
            <span>Close</span>
          </button>
        </div>
        <div className="evaluation-scroll">
          <div className="evaluation-column">
            {load.state === "loading" && <LoadingPlaceholder label="Loading your evaluation..." variant="document" />}
            {load.state === "failed" && (
              <div className="evaluation-message" role="alert">
                <b>Your evaluation could not be opened</b>
                <p>{load.message} Nothing has been changed.</p>
                <button type="button" className="evaluation-button" onClick={editor.retryLoad}>Try again</button>
              </div>
            )}
            {load.state === "ready" && (
              <>
                {/* Whether the document is saved, quiet beside the block count, so the bar above keeps to the board. */}
                <div className="evaluation-meta">
                  <span className="evaluation-eyebrow">Evaluation - {blockCount}</span>
                  <SaveNote editor={editor} />
                </div>
                <LimitedText className="evaluation-text is-title" value={evaluation.title} aria-label="Title"
                  placeholder={matchTitle} data-match-shown={matchShown || undefined}
                  aria-description={matchShown ? "Shows the match until you type your own title." : undefined}
                  onChange={event => {
                    setTitleEdited(true);
                    editor.setTitle(event.target.value);
                  }} />
                {blocks.length === 0 && (
                  <div className="evaluation-empty">
                    <b>Nothing here yet</b>
                    {snapshots ? (
                      <>
                        <p>Snapshots you save from the review land here.</p>
                        <button type="button" className="evaluation-button is-primary" onClick={snapshots.take}>
                          <CameraIcon />Take a snapshot
                        </button>
                      </>
                    ) : <p>Add a heading or body text to start your evaluation.</p>}
                  </div>
                )}
                <div ref={list} className="evaluation-blocks">
                  {blocks.map((block, index) => (
                    <Block key={block.id} block={block} index={index} count={blocks.length} editor={editor}
                      register={register} addAt={addAt} move={move} remove={remove} grab={grab} snapshots={snapshots} />
                  ))}
                  <div ref={dropLine} className="evaluation-drop" />
                </div>
                <div className="evaluation-end">
                  <AddButtons add={kind => addAt(kind, blocks.length)} full={full} />
                  {full && (
                    <p className="evaluation-full">
                      {blocks.length > blockLimit ? tooManyBlocks(blocks.length - blockLimit)
                        : `An evaluation holds up to ${number.format(blockLimit)} blocks. Remove one to add another.`}
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        {removed && (
          <div className="evaluation-undo" role="status" onPointerEnter={() => setUndoHeld(true)}
            onPointerLeave={() => setUndoHeld(false)} onFocus={() => setUndoHeld(true)}
            onBlur={() => setUndoHeld(false)}>
            {/* Putting the block back would go over the limit, so Undo waits until there is room. */}
            <span>{full ? "Block removed. Remove another block to put it back." : "Block removed"}</span>
            <button ref={undoButton} type="button" aria-disabled={full || undefined} onClick={undo}>Undo</button>
          </div>
        )}
      </section>
    </>
  );
}
