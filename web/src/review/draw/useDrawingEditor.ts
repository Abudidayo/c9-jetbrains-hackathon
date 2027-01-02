import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";
import { ApiError, getDrawings, isNothingSaved, saveDrawings } from "../../api/client";
import { useApi } from "../../api/useApi";
import type { GamePoint } from "../../map/types";
import {
  describeDrawing, drawingVersion, drawTools, isMarker, mergeDrawings, readDrawings, sameDrawings, sameDrawingsInAnyOrder, shownAt,
  withPlaceShown, withUnansweredSaves,
} from "./drawings";
import type { Colour, Drawing, DrawTool, Size, Tool, UnansweredSave } from "./drawings";

/** Undo and Redo of one place. Each step is the whole list, so other tabs' changes can be merged into it. */
type Steps = { past: Drawing[][]; future: Drawing[][] };
/** The drawings, and the steps of each place: Undo on round 3 never changes round 5 out of sight (D-068). */
type History = { present: Drawing[]; steps: Record<string, Steps> };
type DrawingState = { synced: Drawing[]; latest: Drawing[]; revision: number; unanswered: UnansweredSave[] };
/** The drawing being carried, and whether it is over the erase area. */
export type Carry = { id: string; over: boolean } | null;
type Rebase = (base: Drawing[], theirs: Drawing[]) => void;

const drawingStates = new Map<string, DrawingState>();
const pendingSaves = new Map<string, Promise<void>>();
// The error and latest drawings outlive Replay so the coach can retry after reopening a game.
const failedSaves = new Map<string, string>();
// Saves the service refused for good, such as for someone who can only view: they are not tried again by themselves.
const refusedSaves = new Set<string>();
// The next try of a save that failed for now, and how long it waits, longer after each failure.
const retries = new Map<string, { timer: ReturnType<typeof setTimeout>; wait: number }>();
const failureListeners = new Set<() => void>();
const rebaseListeners = new Map<string, Set<Rebase>>();
const refreshListeners = new Map<string, Set<() => Promise<void>>>();
const noSteps: Steps = { past: [], future: [] };
// The steps of drawings shown everywhere, before the review says where it is.
const everywhere = "*";
const historyLimit = 50;
const saveAttempts = 3;
const firstRetry = 5_000;
const longestRetry = 60_000;
// Answers that say the same save will be refused again. A sign-in that ended needs the coach first.
const statusesThatLast = (status: number) => status >= 400 && status < 500 && ![408, 409, 412, 425, 429].includes(status);

async function readSaved(gameId: string, signal?: AbortSignal) {
  try {
    const { document, etag } = await getDrawings(gameId, signal);
    return { drawings: readDrawings(document), etag };
  } catch (error) {
    // Only the service's answer that nothing is saved means no drawings yet. Any other 404 must not open an
    // empty map for editing.
    if (isNothingSaved(error)) return { drawings: [], etag: null };
    throw error;
  }
}

async function loadDrawings(gameId: string, signal: AbortSignal) {
  // A review reopened while its previous save is finishing must read after that save.
  while (pendingSaves.has(gameId)) {
    await pendingSaves.get(gameId);
    signal.throwIfAborted();
  }
  signal.throwIfAborted();
  const state = drawingStates.get(gameId);
  if (state && failedSaves.has(gameId)) return state.latest;
  const { drawings: saved } = await readSaved(gameId, signal);
  signal.throwIfAborted();
  drawingStates.set(gameId, { synced: saved, latest: saved, revision: 0, unanswered: [] });
  return saved;
}

function rebase(gameId: string, state: DrawingState, base: Drawing[], theirs: Drawing[]) {
  state.latest = mergeDrawings(base, state.latest, theirs);
  rebaseListeners.get(gameId)?.forEach(listener => listener(base, theirs));
}

// The caller holds the tab lock through the read and write. The service checks for saves from other browsers.
async function saveOver(gameId: string, state: DrawingState) {
  let mine = state.latest;
  for (let attempt = 0; attempt < saveAttempts; attempt++) {
    const { drawings: theirs, etag } = await readSaved(gameId).catch((cause: unknown) => {
      // Without the saved copy this save could replace drawings it never saw, so nothing is written.
      // A service that can't be reached, or a sign-in that ended, keeps its own message.
      if (cause instanceof ApiError && (cause.status === null || cause.status === 401 || cause.status === 502)) throw cause;
      throw new Error("The saved drawings for this game could not be read, so they were not replaced. Your latest changes are not saved yet.", { cause });
    });
    const base = withUnansweredSaves(state.synced, state.unanswered, theirs);
    const content = mergeDrawings(base, mine, theirs);
    // What the read found now counts as saved, as when the tab reloads the drawings, even if this write fails.
    // A later try, automatic or the coach's, then puts only this tab's own changes on top of newer drawings,
    // so a change the read already showed, such as an erase another browser then undid, is not made again.
    state.synced = theirs;
    state.unanswered = [];
    if (content !== mine) rebase(gameId, state, base, theirs);
    mine = content;
    const document = { schema_version: drawingVersion, updated_at: new Date().toISOString(), content };
    try {
      await saveDrawings(gameId, document, etag);
    } catch (error) {
      // The service refused the write because another browser saved after the read, so nothing was written.
      if (error instanceof ApiError && error.status === 412 && error.fromService) continue;
      // Only an error answer from the service itself shows that nothing was written. Without an answer, or
      // with one that can't be read or came from something in between, such as the development server's
      // proxy after losing the connection, the save may have been written, so the saved drawings are read
      // again to find out. If they can't be read now, the next save checks them for this save's changes.
      if (!(error instanceof ApiError) || error.fromService) throw error;
      const after = await readSaved(gameId).catch(() => null);
      if (!after) {
        state.unanswered.push({ theirs, content });
        throw error;
      }
      // The saved drawings show what this save wrote, even with another browser's changes on top, and they
      // count as saved, as when the tab reloads. So a later save doesn't undo those changes, such as another
      // browser erasing a drawing this save added. The save failed only if what it sent isn't there.
      const written = withUnansweredSaves(theirs, [{ theirs, content }], after.drawings);
      state.synced = after.drawings;
      if (!sameDrawingsInAnyOrder(written, after.drawings)) rebase(gameId, state, written, after.drawings);
      if (!sameDrawingsInAnyOrder(written, content)) throw error;
      return;
    }
    state.synced = content;
    return;
  }
  throw new Error("The saved drawings for this game kept changing in another browser, so they were not replaced. Your latest changes are not saved yet.");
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

/** Whether the service itself refused the save in a way that will not change by trying again. */
function refusedForGood(error: unknown) {
  const answer = error instanceof ApiError ? error : error instanceof Error && error.cause instanceof ApiError ? error.cause : null;
  return Boolean(answer?.fromService && answer.status !== null && statusesThatLast(answer.status));
}

function retryAll() {
  for (const gameId of failedSaves.keys()) retryFailedSave(gameId);
}

/**
 * A save that failed for now is tried again by itself: when the browser says the internet is back, on the next
 * change from elsewhere, back on the tab, and after a wait that grows to a minute. One the service refused for good
 * waits for the coach.
 */
function setFailedSave(gameId: string, message?: string, lasting = false) {
  const retry = retries.get(gameId);
  clearTimeout(retry?.timer);
  if (message) {
    failedSaves.set(gameId, message);
    if (lasting) {
      refusedSaves.add(gameId);
      retries.delete(gameId);
    } else {
      refusedSaves.delete(gameId);
      const wait = retry ? Math.min(retry.wait * 2, longestRetry) : firstRetry;
      retries.set(gameId, { wait, timer: setTimeout(() => retryFailedSave(gameId), wait) });
    }
  } else {
    refusedSaves.delete(gameId);
    retries.delete(gameId);
    if (!failedSaves.delete(gameId)) return;
  }
  if (retries.size) window.addEventListener("online", retryAll);
  else window.removeEventListener("online", retryAll);
  guardLeaving();
  failureListeners.forEach(listener => listener());
}

async function flushSaves(gameId: string, state: DrawingState) {
  let revision: number;
  do {
    revision = state.revision;
    function save() {
      revision = state.revision;
      return saveOver(gameId, state);
    }
    try {
      if (navigator.locks) await navigator.locks.request(`team-scouter-drawings:${gameId}`, save);
      else await save();
      if (state.revision === revision) setFailedSave(gameId);
    } catch (error) {
      if (state.revision === revision) {
        setFailedSave(gameId, error instanceof Error ? error.message : "Could not reach the local match service.",
          refusedForGood(error));
      }
    }
    // Edits made during the save can all go in the next full document.
  } while (state.revision !== revision);
  pendingSaves.delete(gameId);
  guardLeaving();
}

function startSaving(gameId: string, state: DrawingState) {
  if (!pendingSaves.has(gameId)) pendingSaves.set(gameId, Promise.resolve().then(() => flushSaves(gameId, state)));
}

function queueSave(gameId: string, drawings: Drawing[]) {
  const state = drawingStates.get(gameId);
  if (!state) return;
  state.latest = drawings;
  state.revision++;
  startSaving(gameId, state);
  setFailedSave(gameId);
  guardLeaving();
}

/**
 * Tries a save that failed for now again, with the latest drawings, and says whether it did. The message stays until
 * the save goes in. A save already under way reads the saved drawings itself.
 */
function retryFailedSave(gameId: string) {
  const state = drawingStates.get(gameId);
  if (!state || !failedSaves.has(gameId) || refusedSaves.has(gameId)) return false;
  clearTimeout(retries.get(gameId)?.timer);
  startSaving(gameId, state);
  return true;
}

/** Reads the saved drawings again now and merges them in, as on focus: someone else in a shared game saved them. */
async function refreshDrawings(gameId: string) {
  await Promise.all([...refreshListeners.get(gameId) ?? []].map(refresh => refresh()));
}

/**
 * Reads the saved drawings again and merges them in: someone else in a shared game saved them, or the connection is
 * back. A save of this page's that failed for now goes out instead, and merges them in as it saves.
 */
export async function catchUpDrawings(gameId: string) {
  if (!retryFailedSave(gameId)) await refreshDrawings(gameId);
  await pendingSaves.get(gameId);
}

export const undoShortcut = "Control+Z Meta+Z";
// Fields the coach types into keep their own keys. The time slider and the round choices are inputs that aren't typed
// into, so the drawing shortcuts still work while one has focus.
export const typingFields =
  "input:not([type='range']):not([type='radio']):not([type='checkbox']), textarea, select, [contenteditable]";

/**
 * The coach's drawings for one game. `canEdit` is false for someone who can only view a shared game: nothing can be
 * drawn and nothing is saved. `setPlace` says where the review is; the map shows and edits the drawings of that place.
 */
export function useDrawingEditor(gameId: string, available: boolean, canEdit = true) {
  const [attempt, setAttempt] = useState(0);
  const load = useCallback((signal: AbortSignal) => {
    void attempt; // Give useApi a new request identity on retry.
    return loadDrawings(gameId, signal);
  }, [gameId, attempt]);
  const { data, error, loading } = useApi(load);
  const [history, setHistory] = useState<History>();
  const saveError = useSyncExternalStore(watchFailures, () => failedSaves.get(gameId)) ?? null;
  const [tool, setTool] = useState<Tool>("Move");
  const [colour, setColour] = useState<Colour>("White");
  const [size, setSize] = useState<Size>("Medium");
  const [markerLabel, setMarkerLabel] = useState("");
  const [textPoint, setTextPoint] = useState<GamePoint | null>(null);
  // While a drawing is being carried, the erase area shows.
  const [carry, setCarry] = useState<Carry>(null);
  // What the last drag to the erase area took away, for screen readers.
  const [erasedNote, setErasedNote] = useState("");
  const [place, setPlace] = useState<string | null>(null);
  const current: History = history ?? { present: data ?? [], steps: {} };
  const enabled = data !== null && available && canEdit;
  const key = place ?? everywhere;
  const steps = current.steps[key] ?? noSteps;
  const all = current.present;
  const shown = useMemo(() => place === null ? all : all.filter(drawing => shownAt(drawing, place)), [all, place]);

  // Bring in other tabs' changes on focus or save without losing this tab's Undo and Redo steps.
  useEffect(() => {
    const state = drawingStates.get(gameId);
    if (data == null || !state) return;
    let reload: AbortController | undefined;
    const refresh = async () => {
      if (document.visibilityState === "hidden" || pendingSaves.has(gameId) || failedSaves.has(gameId)) return;
      reload?.abort();
      const controller = new AbortController();
      reload = controller;
      const revision = state.revision;
      await readSaved(gameId, controller.signal).then(({ drawings: saved }) => {
        if (controller.signal.aborted || state.revision !== revision || sameDrawings(state.synced, saved)) return;
        const base = state.synced;
        state.synced = saved;
        rebase(gameId, state, base, saved);
      }, () => {}); // A failed reload keeps the drawings on screen; a later save reports any problem.
    };
    // Every Undo and Redo step takes the other tab's changes, so none brings back a drawing it erased.
    const applyRebase: Rebase = (base, theirs) => {
      const merge = (snapshot: Drawing[]) => mergeDrawings(base, snapshot, theirs);
      setHistory(shown => ({
        present: merge(shown?.present ?? data),
        steps: Object.fromEntries(Object.entries(shown?.steps ?? {}).map(([at, { past, future }]) =>
          [at, { past: past.map(merge), future: future.map(merge) }])),
      }));
    };
    const listeners = rebaseListeners.get(gameId) ?? new Set<Rebase>();
    listeners.add(applyRebase);
    rebaseListeners.set(gameId, listeners);
    const refreshers = refreshListeners.get(gameId) ?? new Set<() => Promise<void>>();
    refreshers.add(refresh);
    refreshListeners.set(gameId, refreshers);
    const onFocus = () => {
      if (document.visibilityState === "visible" && !retryFailedSave(gameId)) void refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      listeners.delete(applyRebase);
      if (!listeners.size) rebaseListeners.delete(gameId);
      refreshers.delete(refresh);
      if (!refreshers.size) refreshListeners.delete(gameId);
      reload?.abort();
    };
  }, [gameId, data]);

  function update(next: History) {
    setErasedNote("");
    setHistory(next);
    queueSave(gameId, next.present);
  }

  // A gesture that began before another tab's change arrived puts its own change on top of what the
  // map shows now, so that change stays. Where both changed one drawing, the gesture wins. `drawings` and `from` are
  // the drawings shown at this place; the other places' stay as they are.
  function commit(drawings: Drawing[], from = shown) {
    if (!enabled || drawings === from) return;
    const next = from === shown ? drawings : mergeDrawings(from, drawings, shown);
    update({
      present: withPlaceShown(all, next, place),
      steps: { ...current.steps, [key]: { past: [...steps.past, all].slice(-historyLimit), future: [] } },
    });
  }

  // Undo and Redo bring back this place's drawings as they were, and leave the other places' as they are now.
  function undo() {
    const previous = steps.past.at(-1);
    if (!enabled || !previous) return;
    update({
      present: withPlaceShown(all, previous, place, false),
      steps: { ...current.steps, [key]: { past: steps.past.slice(0, -1), future: [all, ...steps.future] } },
    });
  }

  function redo() {
    const [next, ...future] = steps.future;
    if (!enabled || !next) return;
    update({
      present: withPlaceShown(all, next, place, false),
      steps: { ...current.steps, [key]: { past: [...steps.past, all], future } },
    });
  }

  function select(next: Tool, label?: string) {
    setTool(next);
    setTextPoint(null);
    setMarkerLabel(isMarker(next) ? label?.trim() || next : "");
  }

  function submitText(value: string) {
    const label = value.trim();
    if (textPoint && label) {
      commit([...shown, { id: crypto.randomUUID(), kind: "Text", points: [textPoint], colour, size, label }]);
    }
    setTextPoint(null);
  }

  function onKeyDown(event: KeyboardEvent | globalThis.KeyboardEvent) {
    const nativeEvent = "nativeEvent" in event ? event.nativeEvent : event;
    if (!enabled || event.defaultPrevented || nativeEvent.isComposing
      || (event.target instanceof Element && event.target.closest(typingFields))) return;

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
    drawings: shown, place, setPlace, enabled, tool, select, colour, setColour, size, setSize, markerLabel, setMarkerLabel,
    textPoint, setTextPoint, submitText, onKeyDown, commit, undo,
    carry, erasedNote,
    setCarry: (next: Carry) => {
      if (next) setErasedNote("");
      setCarry(next);
    },
    // A drawing dropped on the erase area is a normal change, so Undo brings it back.
    eraseCarried: (drawings: Drawing[], from: Drawing[], erased: Drawing) => {
      commit(drawings, from);
      setErasedNote(`Erased ${describeDrawing(erased)}. Undo brings it back.`);
    },
    canUndo: steps.past.length > 0,
    clear: () => { if (shown.length) commit([]); },
    loading, error, retryLoad: () => setAttempt(value => value + 1),
    saveError, retrySave: () => { if (canEdit) queueSave(gameId, all); },
  };
}

export type DrawingEditor = ReturnType<typeof useDrawingEditor>;
