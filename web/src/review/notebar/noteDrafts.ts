import { copyKey, onCopyClosed, type WorkCopy } from "../../api/client";
import type { RoundMoment } from "../evaluation/useEvaluation";

/** What the note bar of a game still has in hand. */
export interface NoteDraft {
  text: string;
  /** The moment the coach started typing it. */
  started: RoundMoment | null;
  /** Notes that went into the evaluation and are still to be saved, with the moment each was started at. */
  sent: { text: string; started: RoundMoment | null }[];
}

const none: NoteDraft = { text: "", started: null, sent: [] };

/**
 * Kept in this tab's memory, so going to the Library and coming back finds the note as it was. While one is
 * unfinished, wherever the coach is in the app, the browser asks before the page closes.
 */
const drafts = new Map<string, NoteDraft>();
const confirmLeave = (event: BeforeUnloadEvent) => event.preventDefault();

export const noteDraft = (copy: WorkCopy) => drafts.get(copyKey(copy)) ?? none;

export function keepNoteDraft(copy: WorkCopy, draft: NoteDraft) {
  const key = copyKey(copy);
  if (draft.text.trim() || draft.sent.length) drafts.set(key, draft);
  else drafts.delete(key);
  if ([...drafts.values()].some(({ text }) => text.trim())) window.addEventListener("beforeunload", confirmLeave);
  else window.removeEventListener("beforeunload", confirmLeave);
}

// Taken out of someone else's shared game, or someone else signed in.
onCopyClosed((copy) => keepNoteDraft(copy, none));
