import { Fragment, useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import type { Answer, AskRequest } from "../../api/client";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import type { FormEvent, RefObject, UIEvent } from "react";
import { LittleHomieFace } from "../evaluation/LittleHomieFace";
import type { Mark } from "../homie/HomieMarks";
import type { SnapshotView } from "../snapshot/snapshotView";
import { AskSignIn } from "./AskSignIn";
import { aboutEconomy, onMap, readHighlight, sameHighlight, type Highlight } from "./highlight";
import { HomieAnswer } from "./HomieAnswer";
import { suggestionsFor } from "./suggestions";
import { questionLimit, type AskAbout, type Question, type useQuestions } from "./useQuestions";
import "./ask.css";

// Where the coach was reading in each game's conversation when they left it, such as at a round of another game.
const leftAt = new Map<string, number>();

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

/** What scrolls the conversation: its own part of the panel, or the whole panel in the narrow layout (ask.css). */
const scrollerOf = (body: HTMLElement) =>
  getComputedStyle(body).overflowY === "visible" ? body.parentElement ?? body : body;

export function AskPanel({ open, economy, close, work, field: input, highlight, clearHighlight, picture, onTyping,
  about, gameId, mapName, openRound, openView, revealed, onAnswer, showOnMap }: {
  open: boolean;
  economy: boolean;
  close: () => void;
  work: ReturnType<typeof useQuestions>;
  field: RefObject<HTMLInputElement | null>;
  /** What the coach highlighted with the pencil. The next question is about it, until New question. */
  highlight: Highlight | null;
  /** Takes the highlight, and what little homie drew, off the map. */
  clearHighlight: () => void;
  /** Draws what a highlight shows, from the match data. */
  picture: (view: SnapshotView) => ReactNode;
  /** Whether a question is being typed. */
  onTyping: (typing: boolean) => void;
  /** What a question is sent with, given what it is about. */
  about: (highlight: Highlight | null) => AskAbout;
  gameId: string;
  mapName: string | null;
  /** Opens a round in Replay, at its start when no moment is given. */
  openRound: (roundNumber: number, seconds: number | null) => void;
  /** Opens the panel that shows a fact, with its filters. */
  openView: (view: SnapshotView) => void;
  /** How many facts of the last answer show so far. All of them when left out. */
  revealed?: number;
  /** Told of each answer once, as it arrives. */
  onAnswer?: (answer: Answer) => void;
  /** Draws an option's plan on the map. Without it no option offers to. */
  showOnMap?: (marks: Mark[]) => void;
}) {
  const { questions, loading, error, unreadable, startOver, canAsk, asking, latest, saveError } = work;
  const [draft, setDraft] = useState("");
  const typing = draft.trim() !== "";
  useEffect(() => onTyping(typing), [onTyping, typing]);
  const scroll = useRef<HTMLDivElement>(null);
  const answered = useRef<HTMLDivElement>(null);
  const hasConversation = questions.length > 0 || highlight !== null;
  const suggestions = suggestionsFor(economy || aboutEconomy(highlight), questions);
  // Each question shows what it was asked about: the highlight goes above the first question asked about it, and the
  // one waiting for a question goes last.
  const highlights = questions.map(({ highlight: saved }) => readHighlight(saved));
  const waiting = highlight && !sameHighlight(highlight, highlights.at(-1) ?? null) ? highlight : null;

  // Where the conversation is read from: its end, the last answer's question, or the place the coach scrolled to.
  const readFrom = useRef<"end" | "answer" | number>("end");
  const placed = useRef(0);
  const cameBackTo = useRef(leftAt.get(gameId));
  const goToPlace = useCallback((to = readFrom.current) => {
    readFrom.current = to;
    const body = scroll.current;
    if (!body || body.closest("[hidden]")) return;
    const scroller = scrollerOf(body);
    // An answer can be longer than the panel, so it is read from its question down.
    scroller.scrollTop = typeof to === "number" ? to : to === "answer" && answered.current
      ? answered.current.offsetTop - (scroller === body ? body.offsetTop : 0) : scroller.scrollHeight;
    placed.current = scroller.scrollTop;
  }, []);
  function onScroll({ currentTarget }: UIEvent<HTMLElement>) {
    const { scrollTop } = currentTarget;
    if (!open || !scroll.current || currentTarget !== scrollerOf(scroll.current)) return;
    if (Math.abs(scrollTop - placed.current) > 1) readFrom.current = scrollTop;
  }

  useEffect(() => {
    // The conversation is read again after a visit to another game, and goes on from where the coach left it.
    const place = questions.length > 0 ? cameBackTo.current : undefined;
    goToPlace(place ?? "end");
    if (place === undefined) return;
    cameBackTo.current = undefined;
    // On a tablet or a phone Ask is under the map, and the page starts at its top again.
    scroll.current?.parentElement?.scrollIntoView?.({ block: "nearest" });
  }, [goToPlace, questions.length, waiting]);
  useEffect(() => () => {
    if (readFrom.current === "end") leftAt.delete(gameId);
    else leftAt.set(gameId, readFrom.current === "answer" ? placed.current : readFrom.current);
  }, [gameId]);

  const arrived = useEffectEvent((answer: Answer) => {
    goToPlace("answer");
    onAnswer?.(answer);
  });
  useEffect(() => {
    if (latest) arrived(latest);
  }, [latest]);
  // The facts come one by one, and there is only room to bring the question up once they are there. A closed panel has
  // no place of its own, so it is put back when it opens.
  useEffect(() => goToPlace(), [goToPlace, open, revealed, saveError]);

  function ask(text: string) {
    const question = text.trim();
    if (!question || !canAsk || asking) return;
    work.ask(question, highlight, about(highlight));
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

  function askAgain(question: Question, about: AskAbout) {
    work.askAgain(question, about);
    // The button that was used goes away while little homie works on it.
    input.current?.focus();
  }

  function answerTo(question: Question, { answer, request }: { answer: Answer; request: AskRequest }) {
    return (
      <HomieAnswer answer={answer} gameId={gameId} mapName={mapName} busy={asking || !canAsk} ask={ask}
        revealed={answer === latest ? revealed : undefined} openRound={openRound} openView={openView}
        choice={{ look: request.look, leave_out: request.leave_out }} showOnMap={showOnMap}
        askAgain={choice => askAgain(question, { ...request, ...choice })} />
    );
  }

  function replyTo(question: Question, highlight: Highlight | null) {
    const reply = work.replyTo(question);
    switch (reply?.state) {
      case "asking": return <p className="ask-answer">Little homie is working on it...</p>;
      case "failed": return (
        <>
          <div className="ask-message">
            <p role="alert">{reply.message}</p>
            <button type="button" className="ask-button" disabled={asking}
              onClick={() => askAgain(question, reply.request)}>Try again</button>
          </div>
          {reply.before && answerTo(question, reply.before)}
        </>
      );
      case "signed-out": return (
        <>
          <AskSignIn refused={reply.refused} signedIn={() => askAgain(question, reply.request)} />
          {reply.before && answerTo(question, reply.before)}
        </>
      );
      case "answered": return answerTo(question, reply);
      default: return (
        <div className="ask-message">
          <p>The answer to this question isn't kept.</p>
          <button type="button" className="ask-button" disabled={asking}
            onClick={() => askAgain(question, about(highlight))}>Ask again</button>
        </div>
      );
    }
  }

  return (
    <aside className="ask-panel" id={askPanelId} aria-label="Ask little homie" hidden={!open} onScroll={onScroll}
      data-state={work.homie({ revealed, asksSoon: typing })}>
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
      <div className="ask-body" ref={scroll} onScroll={onScroll}>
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
          {questions.map((question, index) => {
            const { text, asked_at } = question;
            const highlighted = highlights[index];
            const reply = work.replyTo(question);
            return (
              <Fragment key={`${asked_at}-${index}`}>
                {highlighted && !sameHighlight(highlighted, highlights[index - 1] ?? null)
                  && <HighlightCard highlight={highlighted} picture={picture} />}
                <div className="ask-entry" ref={reply?.state === "answered" && reply.answer === latest ? answered : undefined}>
                  <p className="ask-question">{text}</p>
                  {replyTo(question, highlighted)}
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
            <button type="button" key={text} disabled={asking} onClick={() => ask(text)}>{text}</button>
          ))}
        </div>
      )}
      <form className="ask-form" onSubmit={submit}>
        <input ref={input} aria-label="Ask a question" placeholder={highlight ? `Ask about ${highlight.name}` : "Ask about this game"}
          maxLength={questionLimit}
          value={draft} readOnly={!canAsk} onChange={event => setDraft(event.target.value)} />
        <button type="submit" className="ask-send" aria-label="Ask" disabled={!canAsk || asking}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h11M10.5 5.5L15 10l-4.5 4.5" /></svg>
        </button>
      </form>
      <p className="ask-note">
        Answers are built from counted rounds in this data. The assistant suggests options; the coach decides.
      </p>
    </aside>
  );
}
