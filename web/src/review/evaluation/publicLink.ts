import { namesMatch, type SharedMatch } from "./EvaluationShareMatch";
import type { Evaluation } from "./useEvaluation";

// The standalone reader has no API. Only the shared text goes in the URL fragment, which never reaches a server.
const reader = import.meta.env.VITE_EVALUATION_READER_URL || "https://team-scouter-notes.vercel.app/";
/** The longest link that is offered: longer ones are cut short by some browsers and chat apps. */
export const linkLimit = 32_000;

export type PublicLink =
  | { kind: "ready"; link: string; notesLeftOut: number; titleLeftOut: boolean }
  | { kind: "nothing"; leftOut: boolean }
  | { kind: "too_long" };

/**
 * The public link to an evaluation (DECISIONS D-042): only the headings and text the coach wrote, never snapshots or
 * little homie's words. A note that names the match is left out, and so is a title that names it. An evaluation
 * without a title of its own is headed "Evaluation". A note's round and moment stay here.
 */
export function publicLink(evaluation: Evaluation, match: SharedMatch): PublicLink {
  const lines: [string, string][] = [];
  let notesLeftOut = 0;
  for (const block of evaluation.blocks) {
    if ((block.kind !== "heading" && block.kind !== "text") || !block.text.trim()) continue;
    if (namesMatch(block.text, match)) notesLeftOut += 1;
    // Empty lines around a note go, but not the spaces it starts with: a pasted table starts with an empty cell.
    else lines.push([block.kind === "heading" ? "h2" : "p", block.text.replace(/^\s*\n/, "").trimEnd()]);
  }
  const saved = evaluation.title.trim();
  const titleLeftOut = Boolean(saved) && namesMatch(saved, match);
  const title = titleLeftOut ? "" : saved;
  if (!lines.length && !title) return { kind: "nothing", leftOut: titleLeftOut || notesLeftOut > 0 };
  const link = reader + "#v1." + encodeURIComponent(JSON.stringify([["h1", title || "Evaluation"], ...lines]));
  if (link.length > linkLimit) return { kind: "too_long" };
  return { kind: "ready", link, notesLeftOut, titleLeftOut };
}

type LeftOut = { notesLeftOut: number; titleLeftOut: boolean };

/** What stayed here, or nothing. */
export function leftOutWords({ notesLeftOut, titleLeftOut }: LeftOut) {
  const notes = notesLeftOut ? `${notesLeftOut} ${notesLeftOut === 1 ? "note" : "notes"}` : "";
  const left = [titleLeftOut ? "title" : "", notes].filter(Boolean).join(" and ");
  return left && `${left} left out`;
}

/** What the notice by Copy link says once the link is copied: that it is, and what stayed here. */
export function copiedWords(leftOut: LeftOut) {
  return ["Link copied", leftOutWords(leftOut)].filter(Boolean).join(", ");
}
