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

export const noteDraft = (gameId: string) => drafts.get(gameId) ?? none;

export function keepNoteDraft(gameId: string, draft: NoteDraft) {
  if (draft.text.trim() || draft.sent) drafts.set(gameId, draft);
  else drafts.delete(gameId);
  if ([...drafts.values()].some(({ text }) => text.trim())) window.addEventListener("beforeunload", confirmLeave);
  else window.removeEventListener("beforeunload", confirmLeave);
}
