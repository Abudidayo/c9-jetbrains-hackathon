import { copyKey, onCopyClosed, type WorkCopy } from "../../api/client";
import type { SnapshotSave } from "../evaluation/useEvaluation";
import type { PartTarget, Rect, Taken } from "./snapshotView";

/** A snapshot's note the coach was writing, with what it is of, so it opens again as it was. */
export interface KeptSnapshotNote {
  taken: Taken;
  target: PartTarget;
  at: Rect;
  prefer: "left" | "right";
  note: string;
  /** What little homie put in the box, the last one first. */
  written: string[];
  /** Its save, while it is on its way, so the note comes back saving and is never saved twice. */
  saving?: Promise<SnapshotSave>;
}

/**
 * Kept in this tab's memory, so going Back and coming back to the game finds the note open as it was. While one is
 * kept, wherever the coach is in the app, the browser asks before the page closes.
 */
const kept = new Map<string, KeptSnapshotNote>();
const confirmLeave = (event: BeforeUnloadEvent) => event.preventDefault();

export const keptSnapshotNote = (copy: WorkCopy) => kept.get(copyKey(copy));

/** Keeps the note while it holds text or is saving. Null, or a note with neither, forgets it. */
export function keepSnapshotNote(copy: WorkCopy, note: KeptSnapshotNote | null) {
  const key = copyKey(copy);
  if (note?.note.trim() || note?.saving) kept.set(key, note);
  else kept.delete(key);
  if (kept.size) window.addEventListener("beforeunload", confirmLeave);
  else window.removeEventListener("beforeunload", confirmLeave);
}

// Taken out of someone else's shared game, or someone else signed in.
onCopyClosed((copy) => keepSnapshotNote(copy, null));
