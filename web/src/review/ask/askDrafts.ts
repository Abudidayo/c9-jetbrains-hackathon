import { personLeftEvent } from "../../api/client";

/**
 * A question still being typed to little homie, by game. It is kept in this tab's memory only, so a visit to another
 * game finds it again. Like the rest of Ask it is private: never sent, and gone when someone signs out or someone else
 * signs in.
 */
const drafts = new Map<string, string>();

export const askDraft = (gameId: string) => drafts.get(gameId) ?? "";

export function keepAskDraft(gameId: string, text: string) {
  if (text.trim()) drafts.set(gameId, text);
  else drafts.delete(gameId);
}

window.addEventListener(personLeftEvent, () => drafts.clear());
