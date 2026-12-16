import { useRef, useState } from "react";
import type { Evaluation } from "./useEvaluation";
import "./share.css";

// The standalone reader has no API. Only the reviewed text goes in the URL fragment.
const reader = import.meta.env.VITE_EVALUATION_READER_URL || "https://team-scouter-notes.vercel.app/";

const comparable = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * The notes that can be shared: headings and body text the coach wrote. The saved title never goes: one saved before
 * D-036 can hold the match, whole or in part, so the dialog asks for a public title instead. Snapshots and little
 * homie's text never go either. A note that still names the whole match is left out too, as extra safety.
 */
function publicNotes(evaluation: Evaluation, matchTitle: string) {
  const lines: [string, string][] = [];
  let namesMatch = false;
  for (const block of evaluation.blocks) {
    if ((block.kind !== "heading" && block.kind !== "text") || !block.text.trim()) continue;
    if (names(block.text, matchTitle)) namesMatch = true;
    else lines.push([block.kind === "heading" ? "h2" : "p", block.text.trim()]);
  }
  return { lines, namesMatch };
}

const names = (text: string, matchTitle: string) => {
  const match = comparable(matchTitle);
  return Boolean(match) && comparable(text).includes(match);
};

export function EvaluationShare({ evaluation, matchTitle = "" }: { evaluation: Evaluation; matchTitle?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<"ready" | "copied" | "manual">("ready");
  const [lines, setLines] = useState<[string, string][]>([]);
  const [leftOut, setLeftOut] = useState(false);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  // Typed by the coach for this link only. It starts empty every time and is never saved.
  const [title, setTitle] = useState("");

  function preview() {
    const notes = publicNotes(evaluation, matchTitle);
    setLines(notes.lines);
    setLeftOut(notes.namesMatch);
    setExcluded(new Set());
    setTitle("");
    setResult("ready");
    dialog.current?.showModal();
  }

  const titleNamesMatch = names(title, matchTitle);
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
      <p>Anyone with the link can read the checked text. Leave out private details and match data.
        The saved title, snapshots, captions and assistant replies stay local.</p>
      <p>This copy cannot be revoked or updated.</p>
      <label className="share-title">Public title
        <input type="text" value={title} placeholder="Evaluation" maxLength={200}
          onChange={event => { setTitle(event.target.value); setResult("ready"); }} />
      </label>
      {titleNamesMatch && <p>Write a public title that does not name this match.</p>}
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
      </div> : <p>No headings or body text to share yet. A public title alone can be shared.</p>}
      {leftOut && <p>Text that names this match is left out, so the match stays on this machine.</p>}
      <div role="status">
        {tooLong && "This link is too long. Select fewer notes."}
        {result === "copied" && "Public link copied."}
        {result === "manual" && <label>Copy the link manually
          <input readOnly value={link} onFocus={event => event.target.select()} />
        </label>}
      </div>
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
