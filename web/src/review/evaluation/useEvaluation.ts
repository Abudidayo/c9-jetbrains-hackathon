import { useCallback, useEffect, useRef, useState } from "react";
import {
  evaluationSavesSettled, getGameWork, isNothingSaved, saveGameWork, trackEvaluationSave,
} from "../../api/client";
import type { components } from "../../api/schema";

export type EvaluationBlock = components["schemas"]["EvaluationBlock"];
export type EvaluationStatus = components["schemas"]["EvaluationStatus"];
/** The blocks a coach adds with the add buttons. Snapshots come from the camera, and little homie's text after C9-46. */
export type NewBlockKind = "heading" | "text";
export type SnapshotView = components["schemas"]["SnapshotView"];
export type SaveState = "idle" | "waiting" | "saving" | "saved" | "failed";

export interface Evaluation {
  title: string;
  blocks: EvaluationBlock[];
  status: EvaluationStatus;
}

/** A removed block and where it stood, so Undo can put it back. */
export interface RemovedBlock {
  block: EvaluationBlock;
  index: number;
}

export const evaluationStatuses: EvaluationStatus[] = ["Not started", "In progress", "Done"];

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

type Load = { state: "loading" } | { state: "ready" } | { state: "failed"; message: string };

/**
 * The coach's evaluation of one game. It is read when the page first opens and stays for the visit. Every change is
 * saved as a whole document, one save after another, so the last change always wins. The status moves from Not
 * started to In progress on the first save of an edit and never moves to Done by itself.
 */
export function useEvaluation(gameId: string, defaultTitle: string, active: boolean) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [evaluation, setEvaluation] = useState<Evaluation>({ title: defaultTitle, blocks: [], status: "Not started" });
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
      try {
        // A review reopened while its last save is on its way reads after that save.
        await evaluationSavesSettled();
        const saved = await getGameWork(gameId, "evaluation", signal);
        next = { title: saved.content.title, blocks: saved.content.blocks, status: saved.status };
        statusSettled.current = true;
      } catch (error) {
        if (signal.aborted) return;
        if (!isNothingSaved(error)) {
          // Never start from an empty page when a saved evaluation could not be read: a save would replace it.
          const message = error instanceof Error ? error.message : "The saved evaluation could not be read.";
          setLoad({ state: "failed", message });
          return;
        }
        next = { title: defaultTitle, blocks: [], status: "Not started" };
      }
      if (signal.aborted) return;
      loaded.current = true;
      latest.current = next;
      setEvaluation(next);
      setLoad({ state: "ready" });
    })();
    return () => controller.abort();
  }, [active, attempt, gameId, defaultTitle]);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (running.current || !dirty.current) return;
    const run = (async () => {
      while (dirty.current) {
        dirty.current = false;
        statusSettled.current = true;
        const { title, blocks, status } = latest.current;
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
          const message = error instanceof Error ? error.message : "Could not reach the local match service.";
          setSave({ state: "failed", message });
          return;
        }
      }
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
    setSave({ state: "waiting", message: null });
    if (delay) timer.current = setTimeout(flush, delay);
    else flush();
  }, [flush]);

  // Leaving the review sends what is waiting for the typing pause, so nothing typed is lost.
  useEffect(() => () => {
    if (timer.current !== undefined) flush();
  }, [flush]);

  // A change that is not saved yet is lost if the page closes, so the browser asks first.
  const unsaved = save.state === "waiting" || save.state === "saving" || save.state === "failed";
  useEffect(() => {
    if (!unsaved) return;
    const confirmLeave = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", confirmLeave);
    return () => window.removeEventListener("beforeunload", confirmLeave);
  }, [unsaved]);

  const setTitle = useCallback((title: string) => change(current => ({ ...current, title }), typingPause), [change]);

  const setText = useCallback((id: string, text: string) => change(current => ({
    ...current,
    blocks: current.blocks.map(block => block.id === id ? editedText(block, text) : block),
  }), typingPause), [change]);

  const add = useCallback((kind: NewBlockKind, index: number) => {
    const block: EvaluationBlock = { id: newBlockId(), kind, text: "" };
    change(current => {
      const blocks = current.blocks.slice();
      blocks.splice(index, 0, block);
      return { ...current, blocks };
    });
    return block.id;
  }, [change]);

  /** Adds a snapshot at the end of the evaluation, as the camera saves it. Returns its id. */
  const addSnapshot = useCallback((snapshot: { view: SnapshotView; title: string; note: string }) => {
    const block: EvaluationBlock = { id: newBlockId(), kind: "snapshot", note_by_little_homie: false, ...snapshot };
    change(current => ({ ...current, blocks: [...current.blocks, block] }));
    return block.id;
  }, [change]);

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
    // The status is the coach's from the moment they choose one.
    statusSettled.current = true;
    change(current => current.status === status ? current : { ...current, status });
  }, [change]);

  const retryLoad = useCallback(() => {
    setLoad({ state: "loading" });
    setAttempt(value => value + 1);
  }, []);

  return {
    load, evaluation, save, flush, retryLoad, setTitle, setText, add, addSnapshot, moveTo, remove, restore, setStatus,
  };
}

export type EvaluationEditor = ReturnType<typeof useEvaluation>;
