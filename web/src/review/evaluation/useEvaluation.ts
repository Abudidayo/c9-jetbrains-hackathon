import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError, beforeSignOut, copyKey, evaluationSavesSettled, getEvaluation, goneWords, isCopyClosed, isNothingSaved, onCopyClosed,
  saveEvaluation, trackEvaluationSave, type WorkCopy,
} from "../../api/client";
import { blockLimit, snapshotDrawingCount, textLimit } from "../../api/limits";
import type { components } from "../../api/schema";
import { useRoom, useWorkCopy } from "../../share/room";
import { holdsNote } from "../littleHomieNote";
import { mergeEvaluations } from "./mergeEvaluation";

export type EvaluationBlock = components["schemas"]["EvaluationBlock"];
export type EvaluationStatus = components["schemas"]["EvaluationStatus"];
/** The blocks a coach adds with the add buttons. Snapshots come from the camera, and little homie's text after C9-46. */
export type NewBlockKind = "heading" | "text";
export type SnapshotView = components["schemas"]["SnapshotView"];
export type RoundMoment = components["schemas"]["RoundMoment"];
/**
 * "failed" can be tried again as it is. "refused" can't: the coach has to change something first. "held": it was
 * locked in elsewhere, so this page's changes wait until the coach unlocks it here. "dropped": the coach can only view
 * now, and changes that could not be saved before gave way to the saved evaluation.
 */
export type SaveState = "idle" | "waiting" | "saving" | "saved" | "failed" | "refused" | "held" | "dropped";
/** How adding a note from the note bar went. */
export type NoteAdd = "added" | "locked" | "full" | "unread" | "loading" | "view_only";

export interface Evaluation {
  title: string;
  blocks: EvaluationBlock[];
  status: EvaluationStatus;
}

/**
 * How saving a snapshot went. It joins the evaluation only once it is saved, so one the service refuses never holds
 * up later saves. `words` are the service's own plain words, when it sent some.
 */
export type SnapshotSave =
  | { saved: true }
  | { saved: false; reason: "failed"; words: string | null }
  | { saved: false; reason: "locked" | "refused" | "too_long" | "full" | "too_big" | "too_much_drawing" };

/** A removed block and where it stood, so Undo can put it back: after the block it followed, or at its place. */
export interface RemovedBlock {
  block: EvaluationBlock;
  index: number;
  /** The ID of the block before it. Null when it was the first. */
  after: string | null;
}

/** Where a block goes, next to another found by its ID, so a change someone else saved meanwhile moves nothing else. */
export type BlockPlace = { before: string } | { after: string };

export const evaluationStatuses: EvaluationStatus[] = ["Not started", "In progress", "Done"];

// What the service takes, read from its schema: the characters one text holds and the blocks one evaluation holds.
export { blockLimit, textLimit };
// The most drawing one snapshot keeps, as the length of its drawings written as compact JSON (SNAPSHOT_DRAWINGS_LIMIT).
// service-value-ok: the service's schema gives this limit only in words, not as a number the web app can read.
// Until it does, this copy must match service/scouter/store.py; the service refuses a larger snapshot either way.
export const snapshotDrawingsLimit = 200_000;

/** Whether a snapshot holds more drawing than one keeps. A snapshot saved before the limit still opens. */
export const tooMuchDrawing = (view: SnapshotView | null) =>
  Boolean(view && "drawings" in view && (view.drawings.length > snapshotDrawingCount
    || JSON.stringify(view.drawings).length > snapshotDrawingsLimit));

/** How many characters a text has, counted as the service counts them. */
export const characters = (text: string) => Array.from(text).length;

function texts({ title, blocks }: Evaluation) {
  return [title, ...blocks.flatMap(block => block.kind === "snapshot" ? [block.title, block.note] : [block.text])];
}

const tooLong = (evaluation: Evaluation) => texts(evaluation).some(text => characters(text) > textLimit);

/** What stops an evaluation from being saved as it is, in the coach's words. An earlier save can be over a limit. */
export function overLimit(evaluation: Evaluation) {
  if (tooLong(evaluation)) return shorten;
  const over = evaluation.blocks.length - blockLimit;
  return over > 0 ? tooManyBlocks(over) : null;
}

export const tooManyBlocks = (over: number) =>
  `Over ${blockLimit} blocks: remove ${over} to save`;

// The service's own plain words, or that it could not be reached. Anything else gets the plain fallback.
function plainMessage(error: unknown, fallback: string) {
  if (!(error instanceof ApiError)) return fallback;
  const unreachable = error.status === null || error.status === 502;
  return unreachable || (error.status === 503 && error.fromService) ? error.message : fallback;
}

/** The version of the evaluation last read from or saved on the service. Null when nothing is saved yet. */
interface Saved {
  evaluation: Evaluation | null;
  etag: string | null;
  /** What was sent since without an answer: any of these may be what the service has now. */
  unanswered?: Evaluation[];
}

interface Kept {
  evaluation: Evaluation;
  saved: Saved;
  state: "failed" | "refused" | "held";
  message: string;
  /** A failed save the service refused for good: it is tried again only when the coach asks. */
  waits?: boolean;
}

/**
 * Changes that could not be saved, kept in this tab's memory until they are, for each copy of a game's work
 * (`copyKey`). A save can fail after the coach has left the review, so the next time the same copy opens it offers
 * them again instead of the older saved one. Another copy of the game never sees them.
 */
const unsaved = new Map<string, Kept>();

/**
 * Copies with a change that is not saved yet: waiting for the typing pause, on its way, waiting behind another save
 * or failed. While there is one, wherever the coach is in the app, the browser asks before the page closes.
 */
const unconfirmed = new Set<string>();
const confirmLeave = (event: BeforeUnloadEvent) => event.preventDefault();

export function useConfirmLeave(unsavedText: boolean) {
  useEffect(() => {
    if (!unsavedText) return;
    // Each editor owns its listener so closing it leaves other unsaved work protected.
    const warn = (event: BeforeUnloadEvent) => confirmLeave(event);
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsavedText]);
}

function changedUnsaved(key: string) {
  unconfirmed.add(key);
  window.addEventListener("beforeunload", confirmLeave);
}

function allSaved(key: string) {
  unsaved.delete(key);
  unconfirmed.delete(key);
  if (!unconfirmed.size) window.removeEventListener("beforeunload", confirmLeave);
}

// Taken out of someone else's shared game, or someone else signed in: what could not be saved is dropped.
onCopyClosed((copy) => allSaved(copyKey(copy)));

/**
 * Changes to a copy made outside the review that its saved evaluation (`saved`) does not take: the next time the copy
 * opens they are offered, with why they were refused, or held until the coach unlocks it there.
 */
export function keepUnsaved(copy: WorkCopy, evaluation: Evaluation, saved: Saved, refused: string | null) {
  const key = copyKey(copy);
  unsaved.set(key, refused ? { evaluation, saved, state: "refused", message: refused }
    : { evaluation, saved, state: "held", message: heldWords });
  changedUnsaved(key);
}

const nothingYet: Evaluation = { title: "", blocks: [], status: "Not started" };
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * `mine` on top of `theirs`, which was saved since this page last read or saved it. A block put back with Undo that
 * both have starts from the block as it was removed (`restored`), so what someone else wrote in it meanwhile stays.
 */
function mergeSaved(
  mine: Evaluation, { evaluation, unanswered }: Saved, theirs: Evaluation, statusChosen: boolean,
  restored: ReadonlyMap<string, EvaluationBlock>,
) {
  return mergeEvaluations(mine, evaluation, theirs, statusChosen, unanswered, restored);
}

export function fromDocument(document: { content: { title: string; blocks: EvaluationBlock[] }; status: EvaluationStatus }) {
  return { title: document.content.title, blocks: document.content.blocks, status: document.status };
}

// Typing is saved once the coach pauses. Adding, moving, removing and the status are saved straight away.
const typingPause = 500;
const schemaVersion = 1;
// A save that failed for now is tried again after a wait that grows to a minute, as drawings are.
const firstRetry = 5_000;
const longestRetry = 60_000;

// Each snapshot's block ID, by the view the camera took: saving the same view again, also after going Back and coming
// back to its note, is a try again of that snapshot, so a save that went in though its answer was lost is replaced, not
// added to.
const snapshotIds = new WeakMap<SnapshotView, string>();

let fallbackId = 0;
export function newBlockId() {
  return globalThis.crypto?.randomUUID?.() ?? `block-${Date.now()}-${++fallbackId}`;
}

/**
 * A block's new text. A snapshot's note stays little homie's while it holds enough of the note little homie wrote, as in
 * the camera's note (`holdsNote`). `written` keeps that note for each snapshot, from the coach's first change here.
 */
function editedText(block: EvaluationBlock, text: string, written: Map<string, string>): EvaluationBlock {
  if (block.kind !== "snapshot") return { ...block, text };
  if (block.note_by_little_homie && !written.has(block.id)) written.set(block.id, block.note);
  const homie = written.get(block.id);
  return { ...block, note: text, note_by_little_homie: homie !== undefined && holdsNote(text, homie) };
}

const notSaved = "Your evaluation could not be saved.";
const shorten = "A text is too long. Shorten the one marked below.";
const changedElsewhere = 412;
const tooBig = "The evaluation is too big. Shorten or remove something.";
const refusedVersion = "The local match service would not take this version. Your next change is tried again.";
export const heldWords = "Locked in elsewhere. Your changes are not saved.";
export const droppedWords = "Not saved: you can only view now.";

// Answers that say the same save will be refused again. After a sign-in that ended, the save goes out once the coach is back.
const statusesThatLast = (status: number) => status >= 400 && status < 500 && ![401, 408, 409, 412, 425, 429].includes(status);
const refusedForGood = (error: unknown) =>
  error instanceof ApiError && error.fromService && error.status !== null && statusesThatLast(error.status);

/** Why the service would refuse the same document again, in the coach's words. Null when trying again may save it. */
export function refusedWords(error: unknown) {
  if (!(error instanceof ApiError)) return null;
  return error.tooBig ? tooBig : error.status === 422 ? refusedVersion : null;
}

type Load = { state: "loading" } | { state: "ready" } | { state: "failed"; message: string };

/**
 * The coach's evaluation of one game. It is read when the page first opens and stays for the visit. Every change is
 * saved as a whole document, one save after another, so the last change always wins. The status moves from Not
 * started to In progress on the first save of an edit and never moves to Done by itself. A new evaluation has no
 * title: the page shows the match in its place, and only what the coach types is saved (DECISIONS D-036).
 */
export function useEvaluation(gameId: string, active: boolean) {
  // Someone invited with Can view reads the evaluation and never saves it (docs/LIVE_SHARING.md).
  const { canEdit } = useRoom();
  // The copy this evaluation is made in. Every save of it goes there, or nowhere.
  const copy = useWorkCopy(gameId);
  const key = copyKey(copy);
  const editable = useRef(canEdit);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [evaluation, setEvaluation] = useState<Evaluation>({ title: "", blocks: [], status: "Not started" });
  const [save, setSave] = useState<{ state: SaveState; message: string | null }>({ state: "idle", message: null });
  const latest = useRef(evaluation);
  const loaded = useRef(false);
  // True once a save of this evaluation exists or has been sent, or once the coach has chosen a status.
  const statusSettled = useRef(false);
  // True once the coach has chosen a status in this tab.
  const statusChosen = useRef(false);
  const saved = useRef<Saved>({ evaluation: null, etag: null });
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const running = useRef<Promise<void> | null>(null);
  // True while what was typed just before the coach could only view is sent, if the service still takes it.
  const lastChance = useRef(false);
  // Someone else saved while the first read was on its way, so that read may be older than their save.
  const caughtUpLate = useRef(false);
  // The reading again on its way, and whether someone else saved since it started.
  const refreshing = useRef<Promise<void> | null>(null);
  const savedSince = useRef(false);
  // Blocks put back with Undo, as they were removed.
  const restored = useRef(new Map<string, EvaluationBlock>());

  useEffect(() => {
    if (!active || loaded.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      let next: Evaluation;
      // A review reopened while its last save is on its way reads after that save.
      await evaluationSavesSettled();
      if (signal.aborted) return;
      let kept = unsaved.get(key);
      // Someone who can only view now never sends what they could not save before.
      if (kept && !editable.current) {
        allSaved(key);
        kept = undefined;
        setSave({ state: "dropped", message: droppedWords });
      }
      if (kept) {
        // Changes that could not be saved are newer than the saved evaluation, so they are offered again.
        next = kept.evaluation;
        saved.current = kept.saved;
        statusSettled.current = true;
        // Changes held by a lock from elsewhere wait for Unlock and save.
        dirty.current = kept.state !== "held";
        setSave({ state: kept.state, message: kept.message });
      } else {
        // Null when nothing is saved yet.
        const readSaved = () => getEvaluation(copy, signal).catch((error: unknown) => {
          if (isNothingSaved(error)) return null;
          throw error;
        });
        try {
          caughtUpLate.current = false;
          const read = await readSaved();
          next = read ? fromDocument(read.document) : nothingYet;
          saved.current = { evaluation: read && next, etag: read?.etag ?? null };
          if (read) statusSettled.current = true;
        } catch (error) {
          if (signal.aborted) return;
          // Never start from an empty page when a saved evaluation could not be read: a save would replace it.
          setLoad({ state: "failed", message: plainMessage(error, "The saved evaluation could not be read.") });
          return;
        }
      }
      if (signal.aborted) return;
      loaded.current = true;
      latest.current = next;
      setEvaluation(next);
      setLoad({ state: "ready" });
    })();
    return () => controller.abort();
  }, [active, attempt, copy, key]);

  /**
   * Locked in elsewhere while this page had changes: they stay on the page and in this tab, and nothing is sent until
   * the coach unlocks it here. The browser still asks before the page closes.
   */
  const hold = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    dirty.current = false;
    unsaved.set(key, { evaluation: latest.current, saved: saved.current, state: "held", message: heldWords });
    changedUnsaved(key);
    setSave({ state: "held", message: heldWords });
  }, [key]);

  /**
   * Taken out of the shared game this evaluation is in: what could not be saved there is dropped, never saved
   * anywhere else.
   */
  const gone = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    dirty.current = false;
    allSaved(key);
    setSave({ state: "dropped", message: goneWords });
  }, [key]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (running.current || !dirty.current || !(editable.current || lastChance.current)) return;
    const run = (async () => {
      while (dirty.current) {
        const draft = latest.current;
        // The service would refuse a text or a block count over the limit, so nothing is sent until it fits.
        const over = overLimit(draft);
        if (over) {
          unsaved.set(key, { evaluation: draft, saved: saved.current, state: "refused", message: over });
          setSave({ state: "refused", message: over });
          return;
        }
        dirty.current = false;
        statusSettled.current = true;
        const { title, blocks, status } = draft;
        setSave({ state: "saving", message: null });
        try {
          const etag = await saveEvaluation(copy, {
            schema_version: schemaVersion,
            updated_at: new Date().toISOString(),
            content: { title, blocks },
            status,
          }, saved.current.etag);
          saved.current = { evaluation: draft, etag };
        } catch (caught) {
          dirty.current = true;
          if (caught instanceof ApiError && !caught.fromService) {
            const before = saved.current.unanswered?.filter(sent => sent !== draft) ?? [];
            saved.current = { ...saved.current, unanswered: [...before, draft] };
          }
          let error = caught;
          if (error instanceof ApiError && error.status === changedElsewhere) {
            // Saved from another tab since this one read it: keep what that tab saved where this one changed nothing.
            try {
              const read = await getEvaluation(copy);
              const theirs = fromDocument(read.document);
              const { evaluation: next, held } =
                mergeSaved(latest.current, saved.current, theirs, statusChosen.current, restored.current);
              saved.current = { evaluation: theirs, etag: read.etag };
              latest.current = next;
              setEvaluation(next);
              if (held) return hold();
              continue;
            } catch (readError) {
              error = readError;
            }
          }
          if (isCopyClosed(copy)) return gone();
          // Refused for good, but changed while this save was on its way: the change is sent now. The same words are
          // never sent again. A save that failed for now goes out again by itself, with the change.
          if (refusedForGood(error) && !same(latest.current, draft)) continue;
          const refused = refusedWords(error);
          const state = refused ? "refused" : "failed";
          const message = refused ?? plainMessage(error, notSaved);
          unsaved.set(key, {
            evaluation: latest.current, saved: saved.current, state, message, waits: refusedForGood(error),
          });
          setSave({ state, message });
          return;
        }
      }
      allSaved(key);
      setSave({ state: "saved", message: null });
    })().finally(() => { running.current = null; });
    running.current = run;
    trackEvaluationSave(run);
  }, [copy, key, gone, hold]);

  /** Applies `update` and saves it. False when it changed nothing. */
  const change = useCallback((update: (current: Evaluation) => Evaluation, delay = 0) => {
    if (!editable.current) return false;
    let next = update(latest.current);
    if (next === latest.current) return false;
    if (!statusSettled.current && next.status === "Not started") next = { ...next, status: "In progress" };
    latest.current = next;
    setEvaluation(next);
    dirty.current = true;
    changedUnsaved(key);
    clearTimeout(timer.current);
    timer.current = undefined;
    if (running.current) return true; // The save on its way sends this change after it.
    const over = overLimit(next);
    setSave(over ? { state: "refused", message: over } : { state: "waiting", message: null });
    if (delay) timer.current = setTimeout(flush, delay);
    else flush();
    return true;
  }, [flush, key]);

  // Leaving the review sends what is waiting for the typing pause, so nothing typed is lost.
  useEffect(() => () => {
    if (timer.current !== undefined) flush();
  }, [flush]);

  const setTitle = useCallback((title: string) => change(current => ({ ...current, title }), typingPause), [change]);

  const homieNotes = useRef(new Map<string, string>());
  const setText = useCallback((id: string, text: string) => change(current => ({
    ...current,
    blocks: current.blocks.map(block => block.id === id ? editedText(block, text, homieNotes.current) : block),
  }), typingPause), [change]);

  const setSnapshotTitle = useCallback((id: string, title: string) => change(current => ({
    ...current,
    blocks: current.blocks.map(block => block.id === id && block.kind === "snapshot" ? { ...block, title } : block),
  }), typingPause), [change]);

  /** Adds a block before the one with the ID `before`, or at the end without it or once that block is gone. */
  const add = useCallback((kind: NewBlockKind, before?: string) => {
    if (latest.current.blocks.length >= blockLimit || latest.current.status === "Done") return null;
    const block: EvaluationBlock = { id: newBlockId(), kind, text: "" };
    const added = change(current => {
      const blocks = current.blocks.slice();
      const at = blocks.findIndex(item => item.id === before);
      blocks.splice(at < 0 ? blocks.length : at, 0, block);
      return { ...current, blocks };
    });
    return added ? block.id : null;
  }, [change]);

  /**
   * Saves a snapshot at the end of the evaluation, as the camera takes it, after any save on its way. The snapshot
   * joins the evaluation only once the service has it, so the camera's note can stay open with its text when it is
   * not saved, and a snapshot the service refuses never holds up later saves.
   */
  const addSnapshot = useCallback(async (
    snapshot: { view: SnapshotView; title: string; note: string; note_by_little_homie?: boolean },
    unlock = false,
  ): Promise<SnapshotSave> => {
    if (!editable.current) return { saved: false, reason: "refused" };
    if (tooMuchDrawing(snapshot.view)) return { saved: false, reason: "too_much_drawing" };
    const id = snapshotIds.get(snapshot.view) ?? newBlockId();
    snapshotIds.set(snapshot.view, id);
    const block: EvaluationBlock = { id, kind: "snapshot", note_by_little_homie: false, ...snapshot };
    // On the end, in place of an earlier try of it that the service took.
    const withBlock = (blocks: EvaluationBlock[]) => [...blocks.filter(item => item.id !== id), block];
    // What is waiting for the typing pause goes first, then one save after another.
    if (timer.current !== undefined) flush();
    while (running.current) await running.current;
    const withSnapshot = (current: Evaluation): Evaluation => {
      const status = unlock || (!statusSettled.current && current.status === "Not started")
        ? "In progress" : current.status;
      return { ...current, status, blocks: withBlock(current.blocks) };
    };
    // The evaluation this snapshot is added to, and that with the snapshot on its end.
    let source = latest.current;
    if (source.status === "Done" && !unlock) return { saved: false, reason: "locked" };
    if (source.blocks.length >= blockLimit) return { saved: false, reason: "full" };
    let draft = withSnapshot(source);
    if (tooLong(draft)) return { saved: false, reason: "too_long" };
    let outcome: SnapshotSave = { saved: true };
    const notAdded = (result: SnapshotSave) => {
      outcome = result;
      // The evaluation is as it was. Changes that could not be saved before are still waiting.
      const kept = unsaved.get(key);
      setSave(kept ? { state: kept.state, message: kept.message } : { state: "idle", message: null });
    };
    const run = (async () => {
      setSave({ state: "saving", message: null });
      // The hosted sample keeps the evaluation in the tab and has no version, so the version can be null once saved.
      let etag: string | null = null;
      let sent = false;
      while (!sent) {
        try {
          etag = await saveEvaluation(copy, {
            schema_version: schemaVersion,
            updated_at: new Date().toISOString(),
            content: { title: draft.title, blocks: draft.blocks },
            status: draft.status,
          }, saved.current.etag);
          sent = true;
        } catch (caught) {
          let error = caught;
          if (error instanceof ApiError && error.status === changedElsewhere) {
            // Saved from another tab since this one read it: take that tab's version, keep this tab's changes on top
            // of it and send the snapshot again with them.
            try {
              const read = await getEvaluation(copy);
              const theirs = fromDocument(read.document);
              const merged = mergeSaved(latest.current, saved.current, theirs, statusChosen.current, restored.current);
              source = merged.evaluation;
              // A plain Save doesn't grant permission to unlock a version another tab locked.
              if (theirs.status === "Done" && !unlock) source = { ...source, status: "Done" };
              saved.current = { evaluation: theirs, etag: read.etag };
              // A saved evaluation exists now, so its status is the one saved, never moved on by this snapshot.
              statusSettled.current = true;
              latest.current = source;
              setEvaluation(source);
              // This page's other changes wait for Unlock and save too.
              if (merged.held && !unlock) hold();
              if (source.status === "Done" && !unlock) return notAdded({ saved: false, reason: "locked" });
              if (source.blocks.length >= blockLimit) return notAdded({ saved: false, reason: "full" });
              draft = withSnapshot(source);
              if (tooLong(draft)) return notAdded({ saved: false, reason: "too_long" });
              continue;
            } catch (readError) {
              error = readError;
            }
          }
          if (isCopyClosed(copy)) {
            notAdded({ saved: false, reason: "refused" });
            return gone();
          }
          if (error instanceof ApiError && error.tooBig) return notAdded({ saved: false, reason: "too_big" });
          return notAdded(error instanceof ApiError && error.status === 422
            ? { saved: false, reason: "refused" }
            : { saved: false, reason: "failed", words: plainMessage(error, "") || null });
        }
      }
      statusSettled.current = true;
      if (unlock) statusChosen.current = true;
      // Saved: the same view saved again would be another snapshot.
      snapshotIds.delete(snapshot.view);
      saved.current = { evaluation: draft, etag };
      // Anything changed while the snapshot was on its way is kept, with the snapshot added after it.
      const current = latest.current;
      const status = current.status === source.status ? draft.status : current.status;
      const next = current === source ? draft : { ...current, blocks: withBlock(current.blocks), status };
      latest.current = next;
      setEvaluation(next);
      if (current === source) {
        dirty.current = false;
        allSaved(key);
        setSave({ state: "saved", message: null });
      } else {
        dirty.current = true;
      }
    })().finally(() => { running.current = null; });
    running.current = run;
    trackEvaluationSave(run);
    await run;
    if (dirty.current && latest.current !== source) flush();
    return outcome;
  }, [flush, copy, key, gone, hold]);

  // Nothing moves, comes or goes in an evaluation that is locked in, also when the lock came from someone else during a
  // drag or a click. False when nothing moved.
  const move = useCallback((id: string, place: BlockPlace) => change(current => {
    const block = current.blocks.find(item => item.id === id);
    const blocks = current.blocks.filter(item => item.id !== id);
    const next = "before" in place ? place.before : place.after;
    const at = blocks.findIndex(item => item.id === next);
    if (current.status === "Done" || !block || at < 0) return current;
    blocks.splice("before" in place ? at : at + 1, 0, block);
    return blocks.every((item, index) => item === current.blocks[index]) ? current : { ...current, blocks };
  }), [change]);

  const remove = useCallback((id: string): RemovedBlock | null => {
    const { blocks, status } = latest.current;
    const index = blocks.findIndex(block => block.id === id);
    if (index < 0 || status === "Done") return null;
    const removed = { block: blocks[index], index, after: index > 0 ? blocks[index - 1].id : null };
    return change(current => ({ ...current, blocks: current.blocks.filter(block => block.id !== id) })) ? removed : null;
  }, [change]);

  // A removed block goes back only while there is room for it, and not when it is back already, as when someone else
  // wrote in it meanwhile. False when it did not go back.
  const restore = useCallback(({ block, index, after }: RemovedBlock) => change(current => {
    if (current.status === "Done" || current.blocks.length >= blockLimit
      || current.blocks.some(item => item.id === block.id)) return current;
    restored.current.set(block.id, block);
    const blocks = current.blocks.slice();
    const previous = after === null ? -1 : blocks.findIndex(item => item.id === after);
    blocks.splice(after === null ? 0 : previous < 0 ? Math.min(index, blocks.length) : previous + 1, 0, block);
    return { ...current, blocks };
  }), [change]);

  const setStatus = useCallback((status: EvaluationStatus) => {
    // The status is the coach's from the moment they choose one. The first choice is saved even when it is the
    // status already shown, so a later edit can't move it.
    const firstChoice = !statusSettled.current;
    statusSettled.current = true;
    statusChosen.current = true;
    change(current => current.status === status && !firstChoice ? current : { ...current, status });
  }, [change]);

  /**
   * Adds a note from the note bar at the end, with the round and moment the coach was watching when they started to
   * write it. It goes in as text and is saved as any change is.
   */
  const addNote = useCallback((text: string, moment: RoundMoment | null): NoteAdd => {
    if (!editable.current) return "view_only";
    if (load.state === "failed") return "unread";
    if (load.state === "loading") return "loading";
    if (latest.current.status === "Done") return "locked";
    if (latest.current.blocks.length >= blockLimit) return "full";
    const block: EvaluationBlock = moment
      ? { id: newBlockId(), kind: "text", text, moment: { round_number: moment.round_number, seconds: moment.seconds } }
      : { id: newBlockId(), kind: "text", text };
    change(current => ({ ...current, blocks: [...current.blocks, block] }));
    return "added";
  }, [change, load.state]);

  /** What is on the page on top of an evaluation saved elsewhere since, saved when it differs. */
  const takeIn = useCallback((theirs: Evaluation, etag: string | null) => {
    const { evaluation: next, held } =
      mergeSaved(latest.current, saved.current, theirs, statusChosen.current, restored.current);
    saved.current = { evaluation: theirs, etag };
    statusSettled.current = true;
    if (!same(next, latest.current)) {
      latest.current = next;
      setEvaluation(next);
    }
    if (held) return hold();
    if (same(next, theirs)) return;
    dirty.current = true;
    changedUnsaved(key);
    if (timer.current === undefined && !running.current) flush();
  }, [flush, key, hold]);

  const readAgain = useCallback(async () => {
    while (running.current) await running.current;
    const before = saved.current.etag;
    let read;
    try {
      read = await getEvaluation(copy);
    } catch {
      // Nothing saved yet, or out of reach: the next save reads it again anyway.
      return;
    }
    // Saved from here meanwhile, or nothing new: this page already has the newer version.
    if (saved.current.etag !== before || (read.etag !== null && read.etag === before)) return;
    const theirs = fromDocument(read.document);
    if (!editable.current) {
      // What could not be saved is put right once the coach can only view (`viewOnly`).
      if (dirty.current || unsaved.has(key)) return;
      saved.current = { evaluation: theirs, etag: read.etag };
      latest.current = theirs;
      setEvaluation(theirs);
      return;
    }
    takeIn(theirs, read.etag);
  }, [copy, key, takeIn]);

  /**
   * Reads the saved evaluation again, as when someone else saved it, and merges it in block by block. What is being
   * typed stays, and a lock from elsewhere holds this page's changes as a save would.
   */
  const refresh = useCallback(async () => {
    // The first read is still on its way: the evaluation opens with it, and is read again then.
    if (!loaded.current) {
      caughtUpLate.current = true;
      return;
    }
    // One read at a time, made again when someone saved meanwhile. Of two at once, the page would take the one that
    // came in first and leave out the other, which can be the newer one.
    savedSince.current = true;
    refreshing.current ??= (async () => {
      try {
        while (savedSince.current) {
          savedSince.current = false;
          await readAgain();
        }
      } finally {
        refreshing.current = null;
      }
    })();
    await refreshing.current;
  }, [readAgain]);

  // Its first read opens it, however old by then: read over instead, it would never open while others keep saving
  // faster than the service answers.
  const ready = load.state === "ready";
  useEffect(() => {
    if (!ready || !caughtUpLate.current) return;
    caughtUpLate.current = false;
    void refresh();
  }, [ready, refresh]);

  /**
   * Changed to Can view: what was typed before is sent if the service still takes it. What it doesn't, or what could
   * not be sent, gives way to the saved evaluation with a short line that says so, and is never sent later.
   */
  const viewOnly = useCallback(async () => {
    const settled = async () => {
      while (running.current) await running.current;
    };
    await settled();
    if (timer.current !== undefined || (dirty.current && !unsaved.has(key))
      || unsaved.get(key)?.state === "failed") {
      lastChance.current = true;
      flush();
      lastChance.current = false;
      await settled();
    }
    if (editable.current || (!dirty.current && !unsaved.has(key))) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    dirty.current = false;
    allSaved(key);
    let read = null;
    try {
      read = await getEvaluation(copy);
    } catch {
      // Out of reach or nothing saved yet: the version this page last read or saved is the saved one.
    }
    if (editable.current) {
      // Can edit again meanwhile: nothing on the page gives way, and it is saved on top of the saved evaluation.
      if (read) takeIn(fromDocument(read.document), read.etag);
      else {
        dirty.current = true;
        changedUnsaved(key);
      }
      if (!dirty.current && !unsaved.has(key)) setSave({ state: "idle", message: null });
      else if (timer.current === undefined && !running.current) flush();
      return;
    }
    const theirs = read ? fromDocument(read.document) : saved.current.evaluation ?? nothingYet;
    if (read) saved.current = { evaluation: theirs, etag: read.etag };
    latest.current = theirs;
    setEvaluation(theirs);
    setSave({ state: "dropped", message: droppedWords });
  }, [flush, copy, key, takeIn]);

  useEffect(() => {
    const could = editable.current;
    editable.current = canEdit;
    if (could && !canEdit) void viewOnly();
    if (!could && canEdit) setSave(now => now.state === "dropped" ? { state: "idle", message: null } : now);
  }, [canEdit, viewOnly]);

  /** A save that failed for now, which goes out again by itself. One the service refused for good waits for the coach. */
  const retriesItself = useCallback(() => {
    const kept = unsaved.get(key);
    return kept?.state === "failed" && !kept.waits;
  }, [key]);

  /** As `refresh`, when the service can be reached again: a save that failed meanwhile goes out by itself. */
  const catchUp = useCallback(async () => {
    await refresh();
    if (retriesItself()) flush();
  }, [flush, refresh, retriesItself]);

  useEffect(() => beforeSignOut(() => {
    if (timer.current !== undefined || unsaved.get(key)?.state === "failed") flush();
  }), [flush, key]);

  // Back to this tab, the evaluation is read again: another tab may have saved it meanwhile.
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === "visible" && loaded.current) void refresh();
    };
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [refresh]);

  // A save that failed for now goes out again by itself, as drawings do: when the browser says the internet is back,
  // and after a wait that grows to a minute. One the service refused waits for the coach: Try again or a change.
  const failed = save.state === "failed";
  const retryWait = useRef(firstRetry);
  useEffect(() => {
    if (save.state === "saved") retryWait.current = firstRetry;
  }, [save.state]);
  useEffect(() => {
    if (!failed || !retriesItself()) return;
    const again = () => {
      if (retriesItself()) flush();
    };
    const timer = setTimeout(() => {
      retryWait.current = Math.min(retryWait.current * 2, longestRetry);
      again();
    }, retryWait.current);
    window.addEventListener("online", again);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", again);
    };
  }, [failed, flush, retriesItself]);

  /** The version of the saved evaluation this page has, as its ETag. Null before anything is saved. */
  const etag = useCallback(() => saved.current.etag, []);

  const retryLoad = useCallback(() => {
    setLoad({ state: "loading" });
    setAttempt(value => value + 1);
  }, []);

  return {
    load, evaluation, save, flush, retryLoad, setTitle, setText, setSnapshotTitle, add, addSnapshot, move, remove,
    restore, setStatus, addNote, refresh, catchUp, etag, canEdit,
  };
}

export type EvaluationEditor = ReturnType<typeof useEvaluation>;
