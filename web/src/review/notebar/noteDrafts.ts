import { copyKey, onCopyClosed, personLeftEvent, type WorkCopy } from "../../api/client";
import type { RoundMoment } from "../evaluation/useEvaluation";

/** What the note bar of a game still has in hand. */
export interface NoteDraft {
  text: string;
  /** The moment the coach started typing it. */
  started: RoundMoment | null;
  /** Notes that went into the evaluation are still to be saved. */
  sent: boolean;
}

const none: NoteDraft = { text: "", started: null, sent: false };

/**
 * Kept in this tab's memory, so going to the Library and coming back finds the note as it was. While one is
 * unfinished, wherever the coach is in the app, the browser asks before the page closes.
 */
const drafts = new Map<string, NoteDraft>();
const confirmLeave = (event: BeforeUnloadEvent) => event.preventDefault();

export const noteDraft = (copy: WorkCopy) => drafts.get(copyKey(copy)) ?? none;

export function keepNoteDraft(copy: WorkCopy, draft: NoteDraft) {
  const key = copyKey(copy);
  if (draft.text.trim() || draft.sent) drafts.set(key, draft);
  else drafts.delete(key);
  guardLeaving();
}

function guardLeaving() {
  if ([...drafts.values()].some(({ text }) => text.trim())) window.addEventListener("beforeunload", confirmLeave);
  else window.removeEventListener("beforeunload", confirmLeave);
}

// Taken out of someone else's shared game, or signed out on the coach's computer.
onCopyClosed((copy) => keepNoteDraft(copy, none));
// The hosted site keeps a person's own work in the tab. What they were writing in someone else's game goes with them.
window.addEventListener(personLeftEvent, () => {
  for (const key of drafts.keys()) if (!key.startsWith("own:")) drafts.delete(key);
  guardLeaving();
});
