import { useEffect, useRef, useState } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import type { FormEvent, RefObject } from "react";
import { LittleHomieFace } from "../evaluation/LittleHomieFace";
import { questionLimit, type useQuestions } from "./useQuestions";
import "./ask.css";

export const askPanelId = "review-ask-panel";

const entryQuestion = "How do we get onto B against their setup?";
const defenseQuestion = "How do they hold A on defense?";
const ecoQuestion = "What do they do on eco rounds?";
const defaultSuggestions = [entryQuestion, defenseQuestion, ecoQuestion];
const economySuggestions = [ecoQuestion, entryQuestion, defenseQuestion];

export function AskPanel({ open, economy, close, work, field: input }: {
  open: boolean;
  economy: boolean;
  close: () => void;
  work: ReturnType<typeof useQuestions>;
  field: RefObject<HTMLInputElement | null>;
}) {
  const { questions, loading, error, unreadable, startOver, canAsk, saveError } = work;
  const [draft, setDraft] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const hasConversation = questions.length > 0;
  const asked = new Set(questions.map(({ text }) => text.trim().toLowerCase()));
  const suggestions = (economy ? economySuggestions : defaultSuggestions)
    .filter(text => !asked.has(text.toLowerCase()));

  useEffect(() => {
    if (open && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [open, questions.length, saveError]);

  function ask(text: string) {
    const question = text.trim();
    if (!question || !canAsk) return;
    work.ask(question);
    setDraft("");
    input.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    ask(draft);
  }

  function reset() {
    work.reset();
    setDraft("");
    input.current?.focus();
  }

  return (
    <aside className="ask-panel" id={askPanelId} aria-label="Ask little homie" hidden={!open}>
      <header className="ask-header">
        {/* Little homie's face before the title, as on the board's Ask panel. */}
        <LittleHomieFace />
        <b>Ask</b>
        <span className="ask-context">{economy ? "Economy" : "This game"}</span>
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
        {canAsk && !hasConversation && <p className="ask-intro">Pick a question below, or type your own.</p>}
        {loading && <LoadingPlaceholder className="ask-message" label="Loading earlier questions..." variant="rows" />}
        {error && (
          <div className="ask-message">
            <p role="alert">Earlier questions could not be loaded. {error.message}</p>
            <button type="button" className="ask-button" onClick={work.retryLoad}>Try again</button>
          </div>
        )}
        {unreadable && <p className="ask-message" role="alert">Earlier questions for this game could not be read.</p>}
        <div role="log" aria-label="Questions and answers">
          {questions.map(({ text, asked_at }, index) => (
            <div className="ask-entry" key={`${asked_at}-${index}`}>
              <p className="ask-question">{text}</p>
              <p className="ask-answer">Little homie can't answer questions yet.</p>
            </div>
          ))}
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
        <input ref={input} aria-label="Ask a question" placeholder="Ask about this game" maxLength={questionLimit}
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
