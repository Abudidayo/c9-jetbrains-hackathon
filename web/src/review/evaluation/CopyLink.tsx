import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { noMatch, type SharedMatch } from "./EvaluationShareMatch";
import { copiedWords, leftOutWords, publicLink } from "./publicLink";
import type { Evaluation } from "./useEvaluation";

type Notice =
  | { tone: "done" | "quiet" | "error"; words: string }
  | { tone: "manual"; link: string; leftOut: string };

// The room kept between a notice and the evaluation's edge.
const edge = 8;
// How long a notice stays. One with the link to copy by hand stays until the coach is done with it.
const noticeTime = { done: 2500, quiet: 3000, error: 5000 };

/**
 * Copy link: one click copies the public link (`publicLink`), and a small notice by the button says it did, and what
 * stayed here. No pop-up and no public title: the link holds what D-042 allows and nothing else.
 */
export function CopyLink({ evaluation, match = noMatch }: { evaluation: Evaluation; match?: SharedMatch }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  // Each click shows its notice afresh, even with the same words.
  const [count, setCount] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const words = useRef<HTMLDivElement>(null);

  // By the button, and moved over where it would stick out of the evaluation, also when the window changes size.
  useLayoutEffect(() => {
    const element = words.current;
    const pageElement = element?.closest(".evaluation-page");
    if (!element || !pageElement || !notice) return;
    const place = () => {
      const page = pageElement.getBoundingClientRect();
      element.style.translate = "";
      const { left, right } = element.getBoundingClientRect();
      const over = Math.max(0, page.left + edge - left) || Math.min(0, page.right - edge - right);
      if (over) element.style.translate = `${over}px`;
    };
    place();
    const resized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(place);
    resized?.observe(pageElement);
    window.addEventListener("resize", place);
    return () => {
      resized?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [notice, count]);

  useEffect(() => {
    if (!notice || notice.tone === "manual") return;
    const timer = setTimeout(() => setNotice(null), noticeTime[notice.tone]);
    return () => clearTimeout(timer);
  }, [notice, count]);

  // The link to copy by hand goes once the coach clicks elsewhere.
  useEffect(() => {
    if (notice?.tone !== "manual") return;
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setNotice(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [notice]);

  async function copy() {
    setCount(value => value + 1);
    const shared = publicLink(evaluation, match);
    if (shared.kind === "nothing") {
      setNotice({ tone: "quiet", words: shared.leftOut ? "Nothing to share: it all names the match" : "Nothing to share yet" });
      return;
    }
    if (shared.kind === "too_long") {
      setNotice({ tone: "error", words: "Too long for a link. Shorten the text." });
      return;
    }
    try {
      await navigator.clipboard.writeText(shared.link);
      setNotice({ tone: "done", words: copiedWords(shared) });
    } catch {
      setNotice({ tone: "manual", link: shared.link, leftOut: leftOutWords(shared) });
    }
  }

  return (
    <div ref={box} className="evaluation-copy" onKeyDown={event => {
      // Esc closes the notice and nothing else.
      if (event.key !== "Escape" || !notice) return;
      event.preventDefault();
      event.stopPropagation();
      // The link's own field goes with the notice, so the button takes the cursor back.
      button.current?.focus();
      setNotice(null);
    }}>
      <button ref={button} type="button" className="evaluation-icon-button" aria-label="Copy link" title="Copy link"
        onClick={event => {
          // Keyboard clicks have detail 0. A double click copies once.
          if (event.detail <= 1) void copy();
        }}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M10 13a5 5 0 0 0 7 .5l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.5l-4 4a5 5 0 0 0 7 7l2-2" />
        </svg>
      </button>
      {/* Always there, so screen readers read each notice as it comes. */}
      <div ref={words} className="evaluation-notice" role="status">
        {notice?.tone === "manual" ? (
          <label key={count} role="alert">
            <span className="form-error">Couldn't copy. Copy it from here:</span>
            <input readOnly value={notice.link} autoFocus onFocus={event => event.currentTarget.select()} />
            {notice.leftOut && <span className="evaluation-notice-left">{notice.leftOut}</span>}
          </label>
        ) : notice && (
          <span key={count} className={notice.tone === "error" ? "form-error" : undefined}
            role={notice.tone === "error" ? "alert" : undefined}>
            {notice.tone === "done" && (
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="m3.5 8.4 2.8 2.8L12.5 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
                  strokeLinejoin="round" />
              </svg>
            )}
            {notice.words}
          </span>
        )}
      </div>
    </div>
  );
}
