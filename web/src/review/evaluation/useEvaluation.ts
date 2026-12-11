import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError, evaluationSavesSettled, getGameWork, isNothingSaved, saveGameWork, trackEvaluationSave,
} from "../../api/client";
import type { components } from "../../api/schema";

export type EvaluationBlock = components["schemas"]["EvaluationBlock"];
export type EvaluationStatus = components["schemas"]["EvaluationStatus"];
/** The blocks a coach adds with the add buttons. Snapshots come from the camera, and little homie's text after C9-46. */
export type NewBlockKind = "heading" | "text";
export type SnapshotView = components["schemas"]["SnapshotView"];
/** "failed" can be tried again as it is. "refused" can't: the coach has to change something first. */
export type SaveState = "idle" | "waiting" | "saving" | "saved" | "failed" | "refused";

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
  | { saved: false; reason: "refused" | "too_long" | "full" };

/** A removed block and where it stood, so Undo can put it back. */
export interface RemovedBlock {
  block: EvaluationBlock;
  index: number;
}

export const evaluationStatuses: EvaluationStatus[] = ["Not started", "In progress", "Done"];

// What the local service takes (service/scouter/store.py): each text up to 20,000 characters, up to 500 blocks.
export const textLimit = 20_000;
export const blockLimit = 500;

/** How many characters a text has, counted as the service counts them. */
export const characters = (text: string) => Array.from(text).length;

function texts({ title, blocks }: Evaluation) {
  return [title, ...blocks.flatMap(block => block.kind === "snapshot" ? [block.title, block.note] : [block.text])];
}

const tooLong = (evaluation: Evaluation) => texts(evaluation).some(text => characters(text) > textLimit);

// The service's own plain words, or that it could not be reached. Anything else gets the plain fallback.
function plainMessage(error: unknown, fallback: string) {
  if (!(error instanceof ApiError)) return fallback;
  const unreachable = error.status === null || error.status === 502;
  return unreachable || (error.status === 503 && error.fromService) ? error.message : fallback;
}

/**
 * Changes that could not be saved, kept in this tab's memory until they are. A save can fail after the coach has
 * left the review, so the next time the evaluation opens it offers them again instead of the older saved one.
 */
const unsaved = new Map<string, { evaluation: Evaluation; state: "failed" | "refused"; message: string }>();
const confirmLeave = (event: BeforeUnloadEvent) => event.preventDefault();

function keepUnsaved(gameId: string, kept: { evaluation: Evaluation; state: "failed" | "refused"; message: string }) {
  unsaved.set(gameId, kept);
  window.addEventListener("beforeunload", confirmLeave);
}

function forgetUnsaved(gameId: string) {
  unsaved.delete(gameId);
  if (!unsaved.size) window.removeEventListener("beforeunload", confirmLeave);
}

// Typing is saved once the coach pauses. Adding, moving, removing and the status are saved straight away.
const typingPause = 500;
const schemaVersion = 1;

let fallbackId = 0;
function newBlockId() {
  return globalThis.crypto?.randomUUID?.() ?? `block-${Date.now()}-${++fallbackId}`;
}

export function moveItem<T>(items: T[], from: number, to: number) {
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function editedText(block: EvaluationBlock, text: string): EvaluationBlock {
  return block.kind === "snapshot" ? { ...block, note: text } : { ...block, text };
}

const notSaved = "Your evaluation could not be saved.";
const shorten = "A text is too long. Shorten the one marked below.";
const refusedVersion = "The local match service would not take this version. Your next change is tried again.";

type Load = { state: "loading" } | { state: "ready" } | { state: "failed"; message: string };

/**
 * The coach's evaluation of one game. It is read when the page first opens and stays for the visit. Every change is
 * saved as a whole document, one save after another, so the last change always wins. The status moves from Not
 * started to In progress on the first save of an edit and never moves to Done by itself. A new evaluation has no
 * title: the page shows the match in its place, and only what the coach types is saved (DECISIONS D-036).
 */
export function useEvaluation(gameId: string, active: boolean) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [evaluation, setEvaluation] = useState<Evaluation>({ title: "", blocks: [], status: "Not started" });
  const [save, setSave] = useState<{ state: SaveState; message: string | null }>({ state: "idle", message: null });
  const latest = useRef(evaluation);
  const loaded = useRef(false);
  // True once a save of this evaluation exists or has been sent, or once the coach has chosen a status.
  const statusSettled = useRef(false);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const running = useRef<Promise<void> | null>(null);

  useEffect(() => {
    if (!active || loaded.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    (async () => {
      let next: Evaluation;
      // A review reopened while its last save is on its way reads after that save.
      await evaluationSavesSettled();
      if (signal.aborted) return;
      const kept = unsaved.get(gameId);
      if (kept) {
        // Changes that could not be saved are newer than the saved evaluation, so they are offered again.
        next = kept.evaluation;
        statusSettled.current = true;
        dirty.current = true;
        setSave({ state: kept.state, message: kept.message });
      } else {
        try {
          const saved = await getGameWork(gameId, "evaluation", signal);
          next = { title: saved.content.title, blocks: saved.content.blocks, status: saved.status };
          statusSettled.current = true;
        } catch (error) {
          if (signal.aborted) return;
          if (!isNothingSaved(error)) {
            // Never start from an empty page when a saved evaluation could not be read: a save would replace it.
            setLoad({ state: "failed", message: plainMessage(error, "The saved evaluation could not be read.") });
            return;
          }
          next = { title: "", blocks: [], status: "Not started" };
        }
      }
      if (signal.aborted) return;
      loaded.current = true;
      latest.current = next;
      setEvaluation(next);
      setLoad({ state: "ready" });
    })();
    return () => controller.abort();
  }, [active, attempt, gameId]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (running.current || !dirty.current) return;
    const run = (async () => {
      while (dirty.current) {
        const draft = latest.current;
        // The service would refuse a text over the limit, so nothing is sent until the coach shortens it.
        if (tooLong(draft)) {
          keepUnsaved(gameId, { evaluation: draft, state: "refused", message: shorten });
          setSave({ state: "refused", message: shorten });
          return;
        }
        dirty.current = false;
        statusSettled.current = true;
        const { title, blocks, status } = draft;
        setSave({ state: "saving", message: null });
        try {
          await saveGameWork(gameId, "evaluation", {
            schema_version: schemaVersion,
            updated_at: new Date().toISOString(),
            content: { title, blocks },
            status,
          });
        } catch (error) {
          dirty.current = true;
          // The same document would be refused again, so it is not offered as is.
          const refused = error instanceof ApiError && error.status === 422;
          const state = refused ? "refused" : "failed";
          const message = refused ? refusedVersion : plainMessage(error, notSaved);
          keepUnsaved(gameId, { evaluation: latest.current, state, message });
          setSave({ state, message });
          return;
        }
      }
      forgetUnsaved(gameId);
      setSave({ state: "saved", message: null });
    })().finally(() => { running.current = null; });
    running.current = run;
    trackEvaluationSave(run);
  }, [gameId]);

  const change = useCallback((update: (current: Evaluation) => Evaluation, delay = 0) => {
    let next = update(latest.current);
    if (next === latest.current) return;
    if (!statusSettled.current && next.status === "Not started") next = { ...next, status: "In progress" };
    latest.current = next;
    setEvaluation(next);
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = undefined;
    if (running.current) return; // The save on its way sends this change after it.
    setSave(tooLong(next) ? { state: "refused", message: shorten } : { state: "waiting", message: null });
    if (delay) timer.current = setTimeout(flush, delay);
    else flush();
  }, [flush]);

  // Leaving the review sends what is waiting for the typing pause, so nothing typed is lost.
  useEffect(() => () => {
    if (timer.current !== undefined) flush();
  }, [flush]);

  // A change that is not saved yet is lost if the page closes, so the browser asks first.
  // Changes that failed are kept by keepUnsaved, which asks too, even after the coach has left the review.
  const pending = save.state === "waiting" || save.state === "saving";
  useEffect(() => {
    if (!pending) return;
    const confirm = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", confirm);
    return () => window.removeEventListener("beforeunload", confirm);
  }, [pending]);

  const setTitle = useCallback((title: string) => change(current => ({ ...current, title }), typingPause), [change]);

  const setText = useCallback((id: string, text: string) => change(current => ({
    ...current,
    blocks: current.blocks.map(block => block.id === id ? editedText(block, text) : block),
  }), typingPause), [change]);

  const setSnapshotTitle = useCallback((id: string, title: string) => change(current => ({
    ...current,
    blocks: current.blocks.map(block => block.id === id && block.kind === "snapshot" ? { ...block, title } : block),
  }), typingPause), [change]);

  const add = useCallback((kind: NewBlockKind, index: number) => {
    if (latest.current.blocks.length >= blockLimit) return null;
    const block: EvaluationBlock = { id: newBlockId(), kind, text: "" };
    change(current => {
      const blocks = current.blocks.slice();
      blocks.splice(index, 0, block);
      return { ...current, blocks };
    });
    return block.id;
  }, [change]);

  /**
   * Saves a snapshot at the end of the evaluation, as the camera takes it, after any save on its way. The snapshot
   * joins the evaluation only once the service has it, so the camera's note can stay open with its text when it is
   * not saved, and a snapshot the service refuses never holds up later saves.
   */
  const addSnapshot = useCallback(async (snapshot: { view: SnapshotView; title: string; note: string }): Promise<SnapshotSave> => {
    const block: EvaluationBlock = { id: newBlockId(), kind: "snapshot", note_by_little_homie: false, ...snapshot };
    // What is waiting for the typing pause goes first, then one save after another.
    if (timer.current !== undefined) flush();
    while (running.current) await running.current;
    const base = latest.current;
    if (base.blocks.length >= blockLimit) return { saved: false, reason: "full" };
    let draft: Evaluation = { ...base, blocks: [...base.blocks, block] };
    if (!statusSettled.current && draft.status === "Not started") draft = { ...draft, status: "In progress" };
    if (tooLong(draft)) return { saved: false, reason: "too_long" };
    let outcome: SnapshotSave = { saved: true };
    const run = (async () => {
      setSave({ state: "saving", message: null });
      try {
        await saveGameWork(gameId, "evaluation", {
          schema_version: schemaVersion,
          updated_at: new Date().toISOString(),
          content: { title: draft.title, blocks: draft.blocks },
          status: draft.status,
        });
      } catch (error) {
        outcome = error instanceof ApiError && error.status === 422
          ? { saved: false, reason: "refused" }
          : { saved: false, reason: "failed", words: plainMessage(error, "") || null };
        // The evaluation is as it was. Changes that could not be saved before are still waiting.
        const kept = unsaved.get(gameId);
        setSave(kept ? { state: kept.state, message: kept.message } : { state: "idle", message: null });
        return;
      }
      statusSettled.current = true;
      // Anything changed while the snapshot was on its way is kept, with the snapshot added after it.
      const current = latest.current;
      const status = current.status === base.status ? draft.status : current.status;
      const next = current === base ? draft : { ...current, blocks: [...current.blocks, block], status };
      latest.current = next;
      setEvaluation(next);
      if (current === base) {
        dirty.current = false;
        forgetUnsaved(gameId);
        setSave({ state: "saved", message: null });
      } else {
        dirty.current = true;
      }
    })().finally(() => { running.current = null; });
    running.current = run;
    trackEvaluationSave(run);
    await run;
    if (dirty.current && latest.current !== base) flush();
    return outcome;
  }, [flush, gameId]);

  const moveTo = useCallback((from: number, to: number) => change(current => {
    if (from === to || from < 0 || to < 0 || from >= current.blocks.length || to >= current.blocks.length) return current;
    return { ...current, blocks: moveItem(current.blocks, from, to) };
  }), [change]);

  const remove = useCallback((id: string): RemovedBlock | null => {
    const index = latest.current.blocks.findIndex(block => block.id === id);
    if (index < 0) return null;
    const removed = { block: latest.current.blocks[index], index };
    change(current => ({ ...current, blocks: current.blocks.filter(block => block.id !== id) }));
    return removed;
  }, [change]);

  const restore = useCallback(({ block, index }: RemovedBlock) => change(current => {
    if (current.blocks.some(item => item.id === block.id)) return current;
    const blocks = current.blocks.slice();
    blocks.splice(Math.min(index, blocks.length), 0, block);
    return { ...current, blocks };
  }), [change]);

  const setStatus = useCallback((status: EvaluationStatus) => {
    // The status is the coach's from the moment they choose one. The first choice is saved even when it is the
    // status already shown, so a later edit can't move it.
    const firstChoice = !statusSettled.current;
    statusSettled.current = true;
    change(current => current.status === status && !firstChoice ? current : { ...current, status });
  }, [change]);

  const retryLoad = useCallback(() => {
    setLoad({ state: "loading" });
    setAttempt(value => value + 1);
  }, []);

  return {
    load, evaluation, save, flush, retryLoad, setTitle, setText, setSnapshotTitle, add, addSnapshot, moveTo, remove,
    restore, setStatus,
  };
}

export type EvaluationEditor = ReturnType<typeof useEvaluation>;
