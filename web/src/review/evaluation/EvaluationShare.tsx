import { useRef, useState, type ReactNode } from "react";
import { namesMatch, noMatch, type SharedMatch } from "./EvaluationShareMatch";
import type { Evaluation } from "./useEvaluation";
import "./share.css";

// The standalone reader has no API. Only the reviewed text goes in the URL fragment.
const reader = import.meta.env.VITE_EVALUATION_READER_URL || "https://team-scouter-notes.vercel.app/";

/**
 * The notes that can be shared: headings and body text the coach wrote. Snapshots and little homie's text never go.
 * A note that names the match is left out.
 */
function publicNotes(evaluation: Evaluation, match: SharedMatch) {
  const lines: [string, string][] = [];
  let leftOut = false;
  for (const block of evaluation.blocks) {
    if ((block.kind !== "heading" && block.kind !== "text") || !block.text.trim()) continue;
    if (namesMatch(block.text, match)) leftOut = true;
    else lines.push([block.kind === "heading" ? "h2" : "p", block.text.trim()]);
  }
  return { lines, leftOut };
}

/**
 * Why the public title starts empty: the saved title names the match, or there is no saved title and the page shows
 * the match in its place.
 */
type TitleHeld = null | "names match" | "match shown";

export function EvaluationShare({ evaluation, match = noMatch }: { evaluation: Evaluation; match?: SharedMatch }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<"ready" | "copied" | "manual">("ready");
  const [lines, setLines] = useState<[string, string][]>([]);
  const [leftOut, setLeftOut] = useState(false);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  // Starts as the saved title when that does not name the match, and is never saved back.
  const [title, setTitle] = useState("");
  const [titleHeld, setTitleHeld] = useState<TitleHeld>(null);

  function preview() {
    const notes = publicNotes(evaluation, match);
    setLines(notes.lines);
    setLeftOut(notes.leftOut);
    setExcluded(new Set());
    const saved = evaluation.title.trim();
    const held: TitleHeld = saved ? (namesMatch(saved, match) ? "names match" : null)
      : (match.title ? "match shown" : null);
    setTitle(held ? "" : saved);
    setTitleHeld(held);
    setResult("ready");
    dialog.current?.showModal();
  }

  const titleNamesMatch = namesMatch(title, match);
  const notes = lines.filter((_, i) => !excluded.has(i));
  const empty = !notes.length && !title.trim();
  const selected: [string, string][] = [["h1", title.trim() || "Evaluation"], ...notes];
  const link = reader + "#v1." + encodeURIComponent(JSON.stringify(selected));
  const tooLong = link.length > 32000;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setResult("copied");
    } catch {
      setResult("manual");
    }
  }

  // Says why the saved title is not in the box, until the coach types one.
  const titleHint = titleNamesMatch || title ? null
    : titleHeld === "names match" ? "Your title names the match, so type a public one."
    : titleHeld === "match shown" ? "Your evaluation shows the match as its title, so type a public one."
    : null;

  // One line under the notes: what stops the copy and what to do about it, or how the copy went. A title that names
  // the match, or a saved title that was held back, already says so under the box.
  let status: ReactNode = null;
  if (empty && !titleHint) {
    status = lines.length ? "Nothing to share yet. Type a public title or check some text."
      : "Nothing to share yet. Type a public title, or add headings or body text to the evaluation.";
  } else if (tooLong) status = "This link is too long. Uncheck some text to make it shorter.";
  else if (result === "copied") status = "Public link copied. Paste it wherever you want to share your notes.";
  else if (result === "manual") {
    status = <label>Your browser did not let us copy the link. Select it here and copy it yourself.
      <input readOnly value={link} onFocus={event => event.target.select()} />
    </label>;
  }

  return <>
    <button type="button" className="evaluation-button" aria-haspopup="dialog" onClick={preview}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M10 13a5 5 0 0 0 7 .5l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.5l-4 4a5 5 0 0 0 7 7l2-2"/>
      </svg>
      Copy public link
    </button>
    <dialog className="share-evaluation" ref={dialog} aria-label="Share evaluation"
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          dialog.current?.close();
        }
      }}>
      <h2>Share evaluation</h2>
      <p>Anyone with the link can read the public title and the checked text. Leave out private details and match
        data. Snapshots, captions and assistant replies stay local.</p>
      <p>This copy cannot be revoked or updated.</p>
      <label className="share-title">Public title
        <input type="text" value={title} placeholder="Evaluation" maxLength={200}
          onChange={event => { setTitle(event.target.value); setResult("ready"); }} />
      </label>
      {titleNamesMatch && <p>This title names the match. Type one that leaves out the other team, the date and the
        score.</p>}
      {titleHint && <p>{titleHint}</p>}
      {lines.length ? <div className="share-lines">
        {lines.map(([kind, text], i) => (
          <label key={i}>
            <input type="checkbox" checked={!excluded.has(i)} onChange={() => {
              const next = new Set(excluded);
              if (next.has(i)) next.delete(i);
              else next.add(i);
              setExcluded(next);
              setResult("ready");
            }} />
            <span data-kind={kind}>{text}</span>
          </label>
        ))}
      </div> : title.trim() && <p>The link will show only the public title. To share notes too, add headings or body
        text to the evaluation.</p>}
      {leftOut && <p>Text that names the match (the other team, the date or the score) is left out, so the match stays
        on this machine.</p>}
      <div role="status" className="share-status">{status}</div>
      <div className="share-actions">
        <button className="evaluation-button" type="button" onClick={() => dialog.current?.close()}>Close</button>
        <button className="evaluation-button is-primary" type="button" disabled={empty || tooLong || titleNamesMatch}
          onClick={copy}>
          Copy link
        </button>
      </div>
    </dialog>
  </>;
}
