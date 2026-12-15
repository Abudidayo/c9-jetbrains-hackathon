import { useRef, useState } from "react";
import type { Evaluation } from "./useEvaluation";
import "./share.css";

// The standalone reader has no API. Only the reviewed text goes in the URL fragment.
const reader = import.meta.env.VITE_EVALUATION_READER_URL || "https://team-scouter-notes.vercel.app/";

function publicText(evaluation: Evaluation) {
  const lines: [string, string][] = [];
  if (evaluation.title.trim()) lines.push(["h1", evaluation.title.trim()]);
  for (const block of evaluation.blocks) {
    if ((block.kind === "heading" || block.kind === "text") && block.text.trim()) {
      lines.push([block.kind === "heading" ? "h2" : "p", block.text.trim()]);
    }
  }
  return lines;
}

export function EvaluationShare({ evaluation }: { evaluation: Evaluation }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [result, setResult] = useState<"ready" | "copied" | "manual">("ready");
  const [lines, setLines] = useState<[string, string][]>([]);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());

  function preview() {
    setLines(publicText(evaluation));
    setExcluded(new Set());
    setResult("ready");
    dialog.current?.showModal();
  }

  const selected = lines.filter((_, i) => !excluded.has(i));
  const empty = !selected.length;
  if (selected[0]?.[0] !== "h1") selected.unshift(["h1", "Evaluation"]);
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
        Snapshots, captions and assistant replies stay local.</p>
      <p>This copy cannot be revoked or updated.</p>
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
      </div> : <p>Add a title, heading or body text to share.</p>}
      <div role="status">
        {tooLong && "This link is too long. Select fewer notes."}
        {result === "copied" && "Public link copied."}
        {result === "manual" && <label>Copy the link manually
          <input readOnly value={link} onFocus={event => event.target.select()} />
        </label>}
      </div>
      <div className="share-actions">
        <button className="evaluation-button" type="button" onClick={() => dialog.current?.close()}>Close</button>
        <button className="evaluation-button is-primary" type="button" disabled={empty || tooLong} onClick={copy}>
          Copy link
        </button>
      </div>
    </dialog>
  </>;
}
