import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { LittleHomieFace } from "../evaluation/LittleHomieFace";
import type { Rect } from "../snapshot/snapshotView";
import { useFocusTrap } from "../snapshot/useFocusTrap";
import { questionLimit } from "./useQuestions";

// The board's question box: 344 pixels wide, 14 from what was highlighted. On a screen narrower than that and its
// gutters, it takes the screen's width less 16 pixels on each side.
const WIDTH = 344;
const GAP = 14;
const EDGE = 8;
const GUTTER = 16;

const composerWidth = () => Math.min(WIDTH, window.innerWidth - 2 * GUTTER);
// The box is never taller than the screen less 8 pixels above and below. A taller one scrolls its suggestions, so the
// question field and Send stay in sight.
const composerMaxHeight = () => Math.max(0, window.innerHeight - 2 * EDGE);

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
const overlap = (start: number, size: number, from: number, to: number) =>
  Math.max(0, Math.min(start + size, to) - Math.max(start, from));

/** Prefer the board's position beside the highlight, then keep it clear above or below on narrow screens. */
function composerPlace(pick: Rect, fullHeight: number, formHeight: number, width: number, bounds: Rect,
  prefer: "left" | "right", stopAt: number) {
  const maxHeight = composerMaxHeight();
  const height = Math.min(fullHeight, maxHeight);
  const bottomEdge = window.innerHeight - EDGE;
  const minLeft = Math.max(bounds.left + EDGE, GUTTER);
  const maxLeft = Math.min(bounds.right - EDGE, window.innerWidth - GUTTER) - width;
  const left = pick.left - GAP - width;
  const right = pick.right + GAP;
  const sides = prefer === "right" ? [right, left] : [left, right];
  const beside = sides.find(x => x >= minLeft && x <= maxLeft && (x !== right || prefer === "left" || x + width <= stopAt));
  if (beside !== undefined) {
    const top = clamp(pick.top, bounds.top + 10, bounds.bottom - height - 10);
    return { left: beside, top: clamp(top, EDGE, bottomEdge - height), width, maxHeight };
  }

  const centred = clamp((pick.left + pick.right - width) / 2, minLeft, maxLeft);
  const above = pick.top - GAP;
  const below = pick.bottom + GAP;
  const roomAbove = above - EDGE;
  const roomBelow = bottomEdge - below;
  // If the full box does not fit, let its suggestions scroll while keeping the form clear.
  const putBelow = roomBelow >= height || roomBelow >= roomAbove;
  const room = putBelow ? roomBelow : roomAbove;
  if (room >= formHeight) {
    const capped = Math.min(maxHeight, room);
    return { left: centred, top: putBelow ? below : above - Math.min(height, capped), width, maxHeight: capped };
  }

  // Even the form would cover the highlight. Moving towards an edge leaves as much of it visible as possible.
  const leastOverlap = (at: number, min: number, max: number, size: number, from: number, to: number) =>
    [at, min, max].reduce((best, next) => overlap(next, size, from, to) < overlap(best, size, from, to) ? next : best);
  return {
    left: leastOverlap(centred, minLeft, maxLeft, width, pick.left, pick.right),
    top: leastOverlap(clamp(pick.top, EDGE, bottomEdge - height), EDGE, bottomEdge - height, height, pick.top, pick.bottom),
    width, maxHeight,
  };
}

function CloseIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

interface ComposerProps {
  /** What was highlighted, as the screen names it. */
  name: string;
  /** Where what was highlighted is on screen now. */
  pick: () => Rect;
  /** A map highlight has its own outline, which follows the rendered board. */
  anchor?: () => SVGRectElement | null;
  prefer: "left" | "right";
  /** The part of the screen the box stays inside, and where the panel beside the map starts. */
  bounds: () => Rect;
  stopAt: () => number;
  /** A block beside the map keeps a solid outline while the box is open. The map shows its own box. */
  outlined: boolean;
  suggestions: string[];
  canAsk: boolean;
  ask: (question: string) => void;
  cancel: () => void;
}

/**
 * The board's question box beside a highlight: "Ask about B Main", a question of the coach's own and a few to pick
 * from. Asking opens Ask with the question and what was highlighted. Escape, or the close button, cancels. The keyboard
 * stays in the box until it closes.
 */
export function HighlightComposer({ name, pick, anchor, prefer, bounds, stopAt, outlined, suggestions, canAsk, ask, cancel }: ComposerProps) {
  const [draft, setDraft] = useState("");
  const [place, setPlace] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const [outline, setOutline] = useState<Rect | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const latest = useRef({ pick, anchor, prefer, bounds, stopAt, cancel });
  useLayoutEffect(() => {
    latest.current = { pick, anchor, prefer, bounds, stopAt, cancel };
  });
  useFocusTrap(box);

  // The board can finish resizing after the window's resize event.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const fit = () => {
      const { pick, anchor, prefer, bounds, stopAt } = latest.current;
      const picked = anchor?.()?.getBoundingClientRect() ?? pick();
      setOutline(picked);
      const width = composerWidth();
      // The height is read at the width the box will have, as a narrower box wraps its questions onto more lines, and
      // in full, before any cap on it.
      element.style.width = `${width}px`;
      const cap = element.style.maxHeight;
      element.style.maxHeight = "none";
      const height = element.offsetHeight;
      const picks = element.querySelector<HTMLElement>(".ask-composer-picks");
      const formHeight = picks ? height - picks.offsetHeight : height;
      element.style.maxHeight = cap;
      setPlace(composerPlace(picked, height, formHeight, width, bounds(), prefer, stopAt()));
    };
    fit();
    let frame = 0;
    const afterResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    const board = latest.current.anchor?.()?.ownerSVGElement;
    const resized = board && typeof ResizeObserver !== "undefined" ? new ResizeObserver(afterResize) : null;
    if (board) resized?.observe(board);
    window.addEventListener("resize", afterResize);
    return () => {
      resized?.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", afterResize);
    };
  }, []);

  // The question field takes the focus once the box is in its place: a box still out of sight can't take it.
  const placed = place !== null;
  useEffect(() => {
    if (placed) field.current?.focus({ preventScroll: true });
  }, [placed]);

  // Escape cancels wherever the focus is, before anything under the box sees the key.
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.cancel();
    };
    document.addEventListener("keydown", keys, true);
    return () => document.removeEventListener("keydown", keys, true);
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = draft.trim();
    if (question && canAsk) ask(question);
  }

  const style: CSSProperties = place ?? { left: -9999, top: 0, width: composerWidth(), visibility: "hidden" };
  return (
    <>
      {outlined && outline && (
        <div className="ask-picked" aria-hidden="true" style={{
          left: outline.left - 3, top: outline.top - 3, width: outline.right - outline.left + 6, height: outline.bottom - outline.top + 6,
        }} />
      )}
      <div ref={box} className="ask-composer" role="dialog" aria-modal="true" aria-labelledby={titleId} data-snapshot-ui
        style={style}>
        <div className="ask-composer-head">
          <LittleHomieFace />
          <b id={titleId}>Ask about {name}</b>
          <button type="button" className="ask-close" aria-label="Close" onClick={cancel}><CloseIcon /></button>
        </div>
        <form className="ask-composer-row" onSubmit={submit}>
          <input ref={field} aria-label="Your question" placeholder={`Ask a question about ${name}`} maxLength={questionLimit}
            value={draft} onChange={(event) => setDraft(event.target.value)} />
          <button type="submit" className="ask-send" aria-label="Send" disabled={!canAsk}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h11M10.5 5.5L15 10l-4.5 4.5" /></svg>
          </button>
        </form>
        {suggestions.length > 0 && (
          <div className="ask-composer-picks">
            <h2 className="ask-composer-pick">Or pick one</h2>
            {suggestions.map((text) => (
              <button type="button" key={text} className="ask-composer-question" disabled={!canAsk} onClick={() => ask(text)}>
                {text}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
