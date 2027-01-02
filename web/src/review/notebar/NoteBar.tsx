import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useWorkCopy } from "../../share/room";
import { textLimit } from "../../api/limits";
import { clockLabel } from "../roundClock";
import type { EvaluationEditor, NoteAdd, RoundMoment } from "../evaluation/useEvaluation";
import { keepNoteDraft, noteDraft } from "./noteDrafts";
import "./notebar.css";

const notAdded: Record<Exclude<NoteAdd, "added">, string> = {
  locked: "Not added: the evaluation is locked in",
  full: "Not added: the evaluation is full",
  unread: "Not added: the evaluation didn't open",
  loading: "Not added yet: the evaluation is still opening",
  view_only: "Not added: you can only view this game",
};

// How long the quiet sign that a note went in stays.
const addedTime = 1600;

const momentWords = (moment: RoundMoment) => `Round ${moment.round_number}, ${clockLabel(moment.seconds)}`;

/**
 * Write while you watch (D-069): a one-line field over the round player. Enter puts the note at the end of the
 * evaluation with the round and moment on the player when the coach started typing it. The round keeps playing, and
 * keys typed here never reach the review's shortcuts. Esc leaves the field and keeps what was typed, and so does
 * looking at another tab or another page.
 */
export function NoteBar({ gameId, shown, open, now, add, blocks, loaded, locked = false, save, retry, evaluationShown = false }: {
  gameId: string;
  /** Whether the Replay is open. Elsewhere the bar is away, with what was typed kept. */
  shown: boolean;
  open: boolean;
  /** The round and moment on the player now. */
  now: RoundMoment | null;
  add: (text: string, moment: RoundMoment | null) => NoteAdd;
  /** What is in the evaluation now. */
  blocks: EvaluationEditor["evaluation"]["blocks"];
  /** Whether the evaluation has been read. */
  loaded: boolean;
  /** Whether the evaluation is locked in. */
  locked?: boolean;
  /** How saving it goes, and sending it again. */
  save: EvaluationEditor["save"];
  retry: () => void;
  /** Whether the evaluation is open beside the map, where its own line says a save failed. */
  evaluationShown?: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  const copy = useWorkCopy(gameId);
  const [kept] = useState(() => noteDraft(copy));
  const [text, setText] = useState(kept.text);
  // The moment the coach started typing this note.
  const [started, setStarted] = useState(kept.started);
  // Why the last note was not added, said only while it is still so: not after Edit, or once the evaluation is read.
  const [notAddedBecause, setProblem] = useState<Exclude<NoteAdd, "added"> | null>(null);
  const stale = (notAddedBecause === "locked" && !locked) || (notAddedBecause === "loading" && loaded);
  const problem = notAddedBecause && !stale ? notAdded[notAddedBecause] : null;
  // Notes of this bar that are in the evaluation and not saved yet: it says "Added" once they are.
  const [sent, setSent] = useState(kept.sent);
  const [added, setAdded] = useState(0);
  const problemId = useId();
  useEffect(() => keepNoteDraft(copy, { text, started, sent }), [copy, text, started, sent]);

  if (sent.length && save.state === "saved") {
    setSent([]);
    setAdded(count => count + 1);
  } else if (sent.length && loaded && save.state === "idle") {
    // Back at the game, with nothing left to save: it was saved after the coach had left.
    setSent([]);
  } else if (sent.length && save.state === "dropped") {
    // Changed to Can view before they were saved: the notes are back in the bar, unsent, for when they can edit again.
    // One that was saved before the change that was not is in the evaluation the page went back to, and stays there.
    const back = sent.filter(note => !blocks.some(block => block.kind === "text" && block.text === note.text
      && block.moment?.round_number === note.started?.round_number && block.moment?.seconds === note.started?.seconds));
    if (back.length) {
      setText([...back.map(note => note.text), text].filter(Boolean).join(" "));
      setStarted(back[0].started ?? started);
    }
    setSent([]);
  }
  const unsaved = sent.length > 0 && (save.state === "failed" || save.state === "refused" || save.state === "held");

  // Turned on from the player, the field takes the cursor. Turned on already when the review opens, it waits, and so it
  // does when turned on in Settings, whose pop-up covers the field on a phone.
  const wasOpen = useRef(open);
  useEffect(() => {
    // Phones give a tapped button no focus, so it is the pop-up being open that counts.
    const underPopUp = Boolean(document.querySelector("[role='dialog']"));
    if (open && !wasOpen.current && !underPopUp) field.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);

  // Sent away while typing here, as when changed to Can view, the keyboard goes to the review as with Esc, and comes
  // back here with the bar, unless it was taken somewhere else meanwhile.
  const typingWhenAway = useRef(false);
  useLayoutEffect(() => {
    const input = field.current;
    if (!shown || !input) return;
    const review = document.getElementById("review-panel");
    const waiting = document.activeElement === document.body || document.activeElement === review;
    if (typingWhenAway.current && waiting) input.focus({ preventScroll: true });
    typingWhenAway.current = false;
    return () => {
      typingWhenAway.current = document.activeElement === input;
      if (typingWhenAway.current) review?.focus({ preventScroll: true });
    };
  }, [shown]);

  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => setAdded(0), addedTime);
    return () => clearTimeout(timer);
  }, [added]);

  function submit() {
    const note = text.trim();
    if (!note) return;
    const moment = started ?? now;
    const result = add(note, moment);
    if (result !== "added") {
      setProblem(result);
      return;
    }
    setText("");
    setStarted(null);
    setProblem(null);
    setAdded(0);
    setSent(notes => [...notes, { text: note, started: moment }]);
  }

  const moment = started ?? now;
  return (
    <div className="note-bar" data-open={open || undefined} inert={!open} hidden={!shown}>
      <div className="note-bar-inner">
        <label className="note-bar-field" data-invalid={problem ? true : undefined}>
          {moment && <span className="note-bar-moment" aria-hidden="true">{momentWords(moment)}</span>}
          <input ref={field} type="text" value={text} maxLength={textLimit} placeholder="Write a note"
            aria-label={moment ? `Note at ${momentWords(moment)}` : "Note"} autoComplete="off" enterKeyHint="done"
            aria-invalid={problem ? true : undefined} aria-describedby={problem ? problemId : undefined}
            onChange={event => {
              const next = event.target.value;
              setText(next);
              setProblem(null);
              if (!next) setStarted(null);
              else if (!text) setStarted(now);
            }}
            onKeyDown={event => {
              // The review's keys (Space, the arrows, the drawing tools) stay out of the note.
              event.stopPropagation();
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                submit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                document.getElementById("review-panel")?.focus({ preventScroll: true });
              }
            }}
            onKeyUp={event => event.stopPropagation()} />
          <span className="note-bar-added" role="status">
            {added > 0 && (
              <span key={added}>
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <path d="m3.5 8.4 2.8 2.8L12.5 5" fill="none" stroke="currentColor" strokeWidth="1.8"
                    strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Added
              </span>
            )}
          </span>
        </label>
        {problem ? <p id={problemId} className="note-bar-problem form-error" role="alert">{problem}</p> : unsaved && (
          // Said once: by the evaluation when it is open beside the map, else here.
          <p className="note-bar-problem form-error" role={evaluationShown ? undefined : "alert"}>
            {save.state === "held" ? save.message : `Not saved. ${save.message}`}
            {save.state === "failed" && <button type="button" onClick={retry}>Try again</button>}
          </p>
        )}
      </div>
    </div>
  );
}
