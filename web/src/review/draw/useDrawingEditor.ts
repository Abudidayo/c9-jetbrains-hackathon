import { useCallback, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { ApiError, getGameWork, saveGameWork } from "../../api/client";
import { useApi } from "../../api/useApi";
import type { GamePoint } from "../../map/types";
import { drawingVersion, drawTools, isMarker, readDrawings } from "./drawings";
import type { Colour, Drawing, DrawTool, Size, Tool } from "./drawings";

const pendingSaves = new Map<string, Promise<void>>();
const historyLimit = 50;

async function loadDrawings(gameId: string, signal: AbortSignal) {
  // A review reopened while its previous save is finishing must read after that save.
  await pendingSaves.get(gameId);
  signal.throwIfAborted();
  try {
    return readDrawings(await getGameWork(gameId, "drawings", signal));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return [];
    throw error;
  }
}

// Each save replaces the whole document, so saves run one after another. A save still waiting
// or running is lost if the page closes, so the browser asks first until every save is done.
function confirmLeave(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true; // Older browsers only ask when this is set.
}

function queueSave(gameId: string, drawings: Drawing[]) {
  const document = { schema_version: drawingVersion, updated_at: new Date().toISOString(), content: drawings };
  const previous = pendingSaves.get(gameId) ?? Promise.resolve();
  const request = previous.then(() => saveGameWork(gameId, "drawings", document));
  // A later full replacement can succeed even if this request fails.
  const settled = request.catch(() => undefined);
  if (!pendingSaves.size) window.addEventListener("beforeunload", confirmLeave);
  pendingSaves.set(gameId, settled);
  void settled.then(() => {
    if (pendingSaves.get(gameId) === settled) pendingSaves.delete(gameId);
    if (!pendingSaves.size) window.removeEventListener("beforeunload", confirmLeave);
  });
  return request;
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
  const [saveError, setSaveError] = useState<string | null>(null);
  const latestSave = useRef(0);
  const [tool, setTool] = useState<Tool>("Move");
  const [colour, setColour] = useState<Colour>("White");
  const [size, setSize] = useState<Size>("Medium");
  const [markerLabel, setMarkerLabel] = useState("");
  const [textPoint, setTextPoint] = useState<GamePoint | null>(null);
  const current = history ?? { past: [], present: data ?? [], future: [] };
  const enabled = data !== null && available;

  function save(drawings: Drawing[]) {
    const version = ++latestSave.current;
    setSaveError(null);
    void queueSave(gameId, drawings).catch((error: unknown) => {
      if (latestSave.current === version) {
        setSaveError(error instanceof Error ? error.message : "Could not reach the local match service.");
      }
    });
  }

  function update(next: History) {
    setHistory(next);
    save(next.present);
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
    saveError, retrySave: () => save(current.present),
  };
}

export type DrawingEditor = ReturnType<typeof useDrawingEditor>;
