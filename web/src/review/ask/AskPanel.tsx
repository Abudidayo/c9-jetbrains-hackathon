import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import type { FormEvent, RefObject } from "react";
import { LittleHomieFace } from "../evaluation/LittleHomieFace";
import type { SnapshotView } from "../snapshot/snapshotView";
import { aboutEconomy, onMap, readHighlight, sameHighlight, type Highlight } from "./highlight";
import { suggestionsFor } from "./suggestions";
import { questionLimit, type useQuestions } from "./useQuestions";
import "./ask.css";

export const askPanelId = "review-ask-panel";
/** What the panel says before anything is asked, as on the board. */
export const ASK_INTRO = "Use the pencil next to little homie to highlight an area of the map or a block on the right. "
  + "Or pick a question below.";


/**
 * What was highlighted, as on the board: a picture of the area of the map beside its name, or the block under its
 * name. The picture is drawn again from the match data, as a snapshot is; its name and what the review showed say
 * the same in words.
 */
function HighlightCard({ highlight, picture }: { highlight: Highlight; picture: (view: SnapshotView) => ReactNode }) {
  const map = onMap(highlight);
  return (
    <figure className="ask-highlight" data-panel={map ? undefined : ""}>
      {map && <div className="ask-highlight-thumb" aria-hidden="true">{picture(highlight.view)}</div>}
      <figcaption className="ask-highlight-words">
        <span className="ask-highlight-eyebrow">Highlighted</span>
        <b>{highlight.name}</b>
        <span>{highlight.context}</span>
      </figcaption>
      {!map && <div className="ask-highlight-quote" aria-hidden="true">{picture(highlight.view)}</div>}
    </figure>
  );
}

export function AskPanel({ open, economy, close, work, field: input, highlight, clearHighlight, picture, onTyping }: {
  open: boolean;
  economy: boolean;
  close: () => void;
  work: ReturnType<typeof useQuestions>;
  field: RefObject<HTMLInputElement | null>;
  /** What the coach highlighted with the pencil. The next question is about it, until New question. */
  highlight: Highlight | null;
  clearHighlight: () => void;
  /** Draws what a highlight shows, from the match data. */
  picture: (view: SnapshotView) => ReactNode;
  /** Whether a question is being typed. */
  onTyping: (typing: boolean) => void;
}) {
  const { questions, loading, error, unreadable, startOver, canAsk, saveError } = work;
  const [draft, setDraft] = useState("");
  const typing = draft.trim() !== "";
  useEffect(() => onTyping(typing), [onTyping, typing]);
  const scroll = useRef<HTMLDivElement>(null);
  const hasConversation = questions.length > 0 || highlight !== null;
  const suggestions = suggestionsFor(economy || aboutEconomy(highlight), questions);
  // Each question shows what it was asked about: the highlight goes above the first question asked about it, and the
  // one waiting for a question goes last.
  const highlights = questions.map(({ highlight: saved }) => readHighlight(saved));
  const waiting = highlight && !sameHighlight(highlight, highlights.at(-1) ?? null) ? highlight : null;

  useEffect(() => {
    if (open && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [open, questions.length, saveError, waiting]);

  function ask(text: string) {
    const question = text.trim();
    if (!question || !canAsk) return;
    work.ask(question, highlight);
    setDraft("");
    input.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    ask(draft);
  }

  // A new question starts without the highlight, as on the board. The coach's own drawings stay.
  function reset() {
    work.reset();
    clearHighlight();
    setDraft("");
    input.current?.focus();
  }

  return (
    <aside className="ask-panel" id={askPanelId} aria-label="Ask little homie" hidden={!open}>
      <header className="ask-header">
        {/* Little homie's face before the title, as on the board's Ask panel. */}
        <LittleHomieFace />
        <b>Ask</b>
        <span className="ask-context">{highlight?.name ?? (economy ? "Economy" : "This game")}</span>
        {(hasConversation || unreadable || startOver) && (
          <button type="button" className="ask-button ask-new" onClick={reset}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.5v11M4.5 10h11" /></svg>
            New question
          </button>
        )}
        <button type="button" className="ask-close" aria-label="Close Ask" onClick={close}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
        </button>
      </header>
      <div className="ask-body" ref={scroll}>
        {canAsk && !hasConversation && <p className="ask-intro">{ASK_INTRO}</p>}
        {loading && <LoadingPlaceholder className="ask-message" label="Loading earlier questions..." variant="rows" />}
        {error && (
          <div className="ask-message">
            <p role="alert">Earlier questions could not be loaded. {error.message}</p>
            <button type="button" className="ask-button" onClick={work.retryLoad}>Try again</button>
          </div>
        )}
        {unreadable && <p className="ask-message" role="alert">Earlier questions for this game could not be read.</p>}
        <div role="log" aria-label="Questions and answers">
          {questions.map(({ text, asked_at }, index) => {
            const about = highlights[index];
            return (
              <Fragment key={`${asked_at}-${index}`}>
                {about && !sameHighlight(about, highlights[index - 1] ?? null) && <HighlightCard highlight={about} picture={picture} />}
                <div className="ask-entry">
                  <p className="ask-question">{text}</p>
                  <p className="ask-answer">Little homie can't answer questions yet.</p>
                </div>
              </Fragment>
            );
          })}
          {waiting && <HighlightCard highlight={waiting} picture={picture} />}
        </div>
        {saveError && (
          <div className="ask-message">
            <p role="alert">Your questions could not be saved. {saveError}</p>
            <button type="button" className="ask-button" onClick={work.retrySave}>Try again</button>
          </div>
        )}
      </div>
      {canAsk && suggestions.length > 0 && (
        <div className="ask-suggestions">
          <h2>{hasConversation ? "Ask next" : "Suggested"}</h2>
          {suggestions.map(text => (
            <button type="button" key={text} onClick={() => ask(text)}>{text}</button>
          ))}
        </div>
      )}
      <form className="ask-form" onSubmit={submit}>
        <input ref={input} aria-label="Ask a question" placeholder={highlight ? `Ask about ${highlight.name}` : "Ask about this game"}
          maxLength={questionLimit}
          value={draft} readOnly={!canAsk} onChange={event => setDraft(event.target.value)} />
        <button type="submit" className="ask-send" aria-label="Ask" disabled={!canAsk}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h11M10.5 5.5L15 10l-4.5 4.5" /></svg>
        </button>
      </form>
      <p className="ask-note">
        Answers are built from counted rounds in this data. The assistant suggests options; the coach decides.
      </p>
    </aside>
  );
}
