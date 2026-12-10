import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";
import { ApiError, getGameWork, saveGameWork } from "../../api/client";
import { useApi } from "../../api/useApi";
import type { GamePoint } from "../../map/types";
import { drawingVersion, drawTools, isMarker, keepOthers, readDrawings } from "./drawings";
import type { Colour, Drawing, DrawTool, Size, Tool } from "./drawings";

type FailedSave = { drawings: Drawing[]; message: string };

const pendingSaves = new Map<string, Promise<void>>();
// The drawings of each game whose latest save failed. They outlive Replay, so reopening the
// game shows them with the error instead of the older saved copy, and the save can be retried.
const failedSaves = new Map<string, FailedSave>();
const latestSaves = new Map<string, number>();
const failureListeners = new Set<() => void>();
// What each game showed in this tab when it last matched the saved copy: loaded, reloaded or saved.
const syncedDrawings = new Map<string, Drawing[]>();
// Games whose last save kept drawings saved elsewhere, so this tab reloads to show them.
const changedElsewhere = new Set<string>();
const changeListeners = new Set<(gameId: string) => void>();
const historyLimit = 50;

async function readSaved(gameId: string, signal?: AbortSignal) {
  try {
    return readDrawings(await getGameWork(gameId, "drawings", signal));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return [];
    throw error;
  }
}

async function loadDrawings(gameId: string, signal: AbortSignal) {
  // A review reopened while its previous save is finishing must read after that save.
  await pendingSaves.get(gameId);
  signal.throwIfAborted();
  const failed = failedSaves.get(gameId);
  if (failed) return failed.drawings;
  const saved = await readSaved(gameId, signal);
  syncedDrawings.set(gameId, saved);
  return saved;
}

// Each save replaces the whole document, so it first reads the saved copy and keeps what another tab
// or window saved since this tab last matched it. Only two saves at the very same moment can still
// lose one of them.
async function saveOver(gameId: string, drawings: Drawing[]) {
  let content = drawings;
  const synced = syncedDrawings.get(gameId);
  if (synced) {
    const saved = await readSaved(gameId).catch((error: unknown) => {
      // A saved copy that can't be read is replaced, as before.
      if (error instanceof ApiError && error.status === 503) return undefined;
      throw error;
    });
    if (saved) content = keepOthers(synced, drawings, saved);
  }
  await saveGameWork(gameId, "drawings", { schema_version: drawingVersion, updated_at: new Date().toISOString(), content });
  syncedDrawings.set(gameId, drawings);
  if (content !== drawings) changedElsewhere.add(gameId);
}

// Each save replaces the whole document, so saves run one after another. A drawing still
// waiting to be saved, or whose save failed, is lost if the page closes, so the browser asks first.
function confirmLeave(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true; // Older browsers only ask when this is set.
}

function guardLeaving() {
  if (pendingSaves.size || failedSaves.size) window.addEventListener("beforeunload", confirmLeave);
  else window.removeEventListener("beforeunload", confirmLeave);
}

function watchFailures(listener: () => void) {
  failureListeners.add(listener);
  return () => { failureListeners.delete(listener); };
}

function setFailedSave(gameId: string, failure?: FailedSave) {
  if (failure) failedSaves.set(gameId, failure);
  else if (!failedSaves.delete(gameId)) return;
  guardLeaving();
  failureListeners.forEach(listener => listener());
}

function queueSave(gameId: string, drawings: Drawing[]) {
  const version = (latestSaves.get(gameId) ?? 0) + 1;
  latestSaves.set(gameId, version);
  setFailedSave(gameId);
  const previous = pendingSaves.get(gameId) ?? Promise.resolve();
  // Only the latest save decides: a later full replacement can succeed even if this one fails.
  const settled = previous.then(() => saveOver(gameId, drawings)).then(
    () => { if (latestSaves.get(gameId) === version) setFailedSave(gameId); },
    (error: unknown) => {
      if (latestSaves.get(gameId) !== version) return;
      const message = error instanceof Error ? error.message : "Could not reach the local match service.";
      setFailedSave(gameId, { drawings, message });
    },
  );
  pendingSaves.set(gameId, settled);
  guardLeaving();
  void settled.then(() => {
    const last = pendingSaves.get(gameId) === settled;
    if (last) pendingSaves.delete(gameId);
    guardLeaving();
    if (last && changedElsewhere.delete(gameId)) changeListeners.forEach(listener => listener(gameId));
  });
}

type History = { past: Drawing[][]; present: Drawing[]; future: Drawing[][] };
export const redoShortcut = "Control+Shift+Z Meta+Shift+Z Control+Y Meta+Y";
export const undoShortcut = "Control+Z Meta+Z";

export function useDrawingEditor(gameId: string, available: boolean) {
  const [attempt, setAttempt] = useState(0);
  const load = useCallback((signal: AbortSignal) => {
    void attempt; // Give useApi a new request identity on retry.
    return loadDrawings(gameId, signal);
  }, [gameId, attempt]);
  const { data, error, loading } = useApi(load);
  const [history, setHistory] = useState<History>();
  const saveError = useSyncExternalStore(watchFailures, () => failedSaves.get(gameId))?.message ?? null;
  const [tool, setTool] = useState<Tool>("Move");
  const [colour, setColour] = useState<Colour>("White");
  const [size, setSize] = useState<Size>("Medium");
  const [markerLabel, setMarkerLabel] = useState("");
  const [textPoint, setTextPoint] = useState<GamePoint | null>(null);
  const current = history ?? { past: [], present: data ?? [], future: [] };
  const enabled = data !== null && available;

  // Coming back to this tab, or saving here over drawings saved elsewhere, reloads what another tab or
  // window saved, unless a change made here is still being saved or failed to save. The reload starts
  // a fresh undo history, so Undo only takes back what was done here after it.
  useEffect(() => {
    if (data == null) return;
    let reload: AbortController | undefined;
    function refresh() {
      if (document.visibilityState === "hidden" || pendingSaves.has(gameId) || failedSaves.has(gameId)) return;
      reload?.abort();
      const controller = new AbortController();
      reload = controller;
      const version = latestSaves.get(gameId);
      readSaved(gameId, controller.signal).then((saved) => {
        // A change made here during the reload is newer, and it is already being saved.
        if (controller.signal.aborted || latestSaves.get(gameId) !== version) return;
        syncedDrawings.set(gameId, saved);
        setHistory((shown) => {
          const present = shown?.present ?? data ?? [];
          return JSON.stringify(saved) === JSON.stringify(present) ? shown : { past: [], present: saved, future: [] };
        });
      }, () => {}); // A failed reload keeps the drawings on screen; a later save reports any problem.
    }
    function changed(game: string) {
      if (game === gameId) refresh();
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    changeListeners.add(changed);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      changeListeners.delete(changed);
      reload?.abort();
    };
  }, [gameId, data]);

  function update(next: History) {
    setHistory(next);
    queueSave(gameId, next.present);
  }

  function commit(drawings: Drawing[]) {
    if (!enabled || drawings === current.present) return;
    update({ past: [...current.past, current.present].slice(-historyLimit), present: drawings, future: [] });
  }

  function undo() {
    const previous = current.past.at(-1);
    if (!enabled || !previous) return;
    update({ past: current.past.slice(0, -1), present: previous, future: [current.present, ...current.future] });
  }

  function redo() {
    const [next, ...future] = current.future;
    if (!enabled || !next) return;
    update({ past: [...current.past, current.present], present: next, future });
  }

  function select(next: Tool) {
    setTool(next);
    setTextPoint(null);
    setMarkerLabel(isMarker(next) ? next : "");
  }

  function submitText(value: string) {
    const label = value.trim();
    if (textPoint && label) commit([...current.present, { kind: "Text", points: [textPoint], colour, size, label }]);
    setTextPoint(null);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!enabled || event.defaultPrevented || event.nativeEvent.isComposing
      || (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]"))) return;

    const key = event.key.toLowerCase();
    if (event.altKey) return;
    if (event.ctrlKey || event.metaKey) {
      if (key === "z" || key === "y") {
        event.preventDefault();
        if (key === "y" || event.shiftKey) redo();
        else undo();
      }
      return;
    }
    const choice = (Object.keys(drawTools) as DrawTool[]).find(option => drawTools[option] === key);
    if (choice && !event.shiftKey) {
      event.preventDefault();
      select(choice);
    }
  }

  return {
    drawings: current.present, enabled, tool, select, colour, setColour, size, setSize, markerLabel, setMarkerLabel,
    textPoint, setTextPoint, submitText, onKeyDown, commit, undo, redo,
    canUndo: current.past.length > 0, canRedo: current.future.length > 0,
    clear: () => { if (current.present.length) commit([]); },
    loading, error, retryLoad: () => setAttempt(value => value + 1),
    saveError, retrySave: () => queueSave(gameId, current.present),
  };
}

export type DrawingEditor = ReturnType<typeof useDrawingEditor>;
