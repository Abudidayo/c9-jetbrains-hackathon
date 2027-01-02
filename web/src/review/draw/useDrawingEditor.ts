import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent } from "react";
import {
  ApiError, beforeSignOut, copyKey, getDrawings, isCopyClosed, isNothingSaved, onCopyClosed, saveDrawings, type WorkCopy,
} from "../../api/client";
import { useApi } from "../../api/useApi";
import type { GamePoint } from "../../map/types";
import { useWorkCopy } from "../../share/room";
import { useConfirmLeave } from "../evaluation/useEvaluation";
import {
  describeDrawing, drawingVersion, drawTools, isMarker, mergeDrawings, readDrawings, sameDrawings, sameDrawingsInAnyOrder, shownAt,
  withChange, withPlaceShown, withUnansweredSaves,
} from "./drawings";
import type { Colour, Drawing, DrawTool, Size, Tool, UnansweredSave } from "./drawings";

/**
 * One change made at a place: the whole list before and after it. Undo and Redo make only that change again, so
 * they never touch what another place changed since. Both lists take other tabs' changes.
 */
type Step = { before: Drawing[]; after: Drawing[] };
/** Undo and Redo of one place. */
type Steps = { past: Step[]; future: Step[] };
/** The drawings, and the steps of each place: Undo on round 3 never changes round 5 out of sight (D-068). */
type History = { present: Drawing[]; steps: Record<string, Steps> };
/** What this page knows of one copy's drawings (`copyKey`). Its saves only ever go to `copy`. */
type DrawingState = { copy: WorkCopy; synced: Drawing[]; latest: Drawing[]; revision: number; unanswered: UnansweredSave[] };
/** The drawing being carried, and whether it is over the erase area. */
export type Carry = { id: string; over: boolean } | null;
type Rebase = (base: Drawing[], theirs: Drawing[]) => void;

// Everything below is kept for each copy of a game's work, by `copyKey`, never by the game alone: the person's own
// work and a shared game's are other copies of the same game.
const drawingStates = new Map<string, DrawingState>();
const pendingSaves = new Map<string, Promise<void>>();
// The error and latest drawings outlive Replay so the coach can retry after reopening a game.
const failedSaves = new Map<string, string>();
// Saves the service refused for good, such as for someone who can only view: they are not tried again by themselves.
const refusedSaves = new Set<string>();
// The next try of a save that failed for now, and how long it waits, longer after each failure.
const retries = new Map<string, { timer: ReturnType<typeof setTimeout>; wait: number }>();
const failureListeners = new Set<() => void>();
// First reads on their way, and whether someone else saved meanwhile: the read is then made again once it is in.
const firstReads = new Map<string, { gameId: string; again: boolean }>();
// Copies opened with a first read that someone saved after, so they are read again once shown.
const openedBehind = new Set<string>();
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

async function readSaved(copy: WorkCopy, signal?: AbortSignal) {
  try {
    const { document, etag } = await getDrawings(copy, signal);
    return { drawings: readDrawings(document), etag };
  } catch (error) {
    // Only the service's answer that nothing is saved means no drawings yet. Any other 404 must not open an
    // empty map for editing.
    if (isNothingSaved(error)) return { drawings: [], etag: null };
    throw error;
  }
}

async function waitForSaves(key: string, signal?: AbortSignal) {
  while (pendingSaves.has(key)) {
    await pendingSaves.get(key);
    signal?.throwIfAborted();
  }
}

/**
 * Reads a copy's drawings. Changes that could not be saved are offered again, unless the person can only view now:
 * then they give way to the saved drawings, and `dropped` says so.
 */
async function loadDrawings(copy: WorkCopy, canEdit: boolean, signal: AbortSignal) {
  const key = copyKey(copy);
  // A review reopened while its previous save is finishing must read after that save.
  await waitForSaves(key, signal);
  signal.throwIfAborted();
  const state = drawingStates.get(key);
  const unsent = Boolean(state && failedSaves.has(key));
  if (state && unsent && canEdit) return { drawings: state.latest, dropped: false };
  const read = { gameId: copy.gameId, again: false };
  firstReads.set(key, read);
  let saved: Drawing[];
  try {
    // It opens with this read, however old by then: read over instead, it would never open while others keep saving
    // faster than the service answers.
    ({ drawings: saved } = await readSaved(copy, signal));
    signal.throwIfAborted();
  } finally {
    if (firstReads.get(key) === read) firstReads.delete(key);
  }
  if (unsent) setFailedSave(key);
  drawingStates.set(key, { copy, synced: saved, latest: saved, revision: 0, unanswered: [] });
  if (read.again) openedBehind.add(key);
  return { drawings: saved, dropped: unsent };
}

function rebase(key: string, state: DrawingState, base: Drawing[], theirs: Drawing[]) {
  state.latest = mergeDrawings(base, state.latest, theirs);
  rebaseListeners.get(key)?.forEach(listener => listener(base, theirs));
}

// The caller holds the tab lock through the read and write. The service checks for saves from other browsers.
async function saveOver(key: string, state: DrawingState) {
  const { copy } = state;
  let mine = state.latest;
  for (let attempt = 0; attempt < saveAttempts; attempt++) {
    const { drawings: theirs, etag } = await readSaved(copy).catch((cause: unknown) => {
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
    if (content !== mine) rebase(key, state, base, theirs);
    mine = content;
    const document = { schema_version: drawingVersion, updated_at: new Date().toISOString(), content };
    try {
      await saveDrawings(copy, document, etag);
    } catch (error) {
      // The service refused the write because another browser saved after the read, so nothing was written.
      if (error instanceof ApiError && error.status === 412 && error.fromService) continue;
      // Only an error answer from the service itself shows that nothing was written. Without an answer, or
      // with one that can't be read or came from something in between, such as the development server's
      // proxy after losing the connection, the save may have been written, so the saved drawings are read
      // again to find out. If they can't be read now, the next save checks them for this save's changes.
      if (!(error instanceof ApiError) || error.fromService) throw error;
      const after = await readSaved(copy).catch(() => null);
      if (!after) {
        state.unanswered.push({ theirs, content });
        throw error;
      }
      // The saved drawings show what this save wrote, even with another browser's changes on top, and they
      // count as saved, as when the tab reloads. So a later save doesn't undo those changes, such as another
      // browser erasing a drawing this save added. The save failed only if what it sent isn't there.
      const written = withUnansweredSaves(theirs, [{ theirs, content }], after.drawings);
      state.synced = after.drawings;
      if (!sameDrawingsInAnyOrder(written, after.drawings)) rebase(key, state, written, after.drawings);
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

/** Why a save failed, as said after "Drawings not saved." */
function failedWords(error: unknown) {
  if (error instanceof ApiError && error.tooBig) return "There are too many. Undo or erase some.";
  return error instanceof Error ? error.message : "Could not reach the local match service.";
}

/** Whether the service itself refused the save in a way that will not change by trying again. */
function refusedForGood(error: unknown) {
  const answer = error instanceof ApiError ? error : error instanceof Error && error.cause instanceof ApiError ? error.cause : null;
  return Boolean(answer?.fromService && answer.status !== null && statusesThatLast(answer.status));
}

function retryAll() {
  for (const key of failedSaves.keys()) retryFailedSave(key);
}

/**
 * A save that failed for now is tried again by itself: when the browser says the internet is back, on the next
 * change from elsewhere, back on the tab, and after a wait that grows to a minute. One the service refused for good
 * waits for the coach.
 */
function setFailedSave(key: string, message?: string, lasting = false) {
  const retry = retries.get(key);
  clearTimeout(retry?.timer);
  if (message) {
    failedSaves.set(key, message);
    if (lasting) {
      refusedSaves.add(key);
      retries.delete(key);
    } else {
      refusedSaves.delete(key);
      const wait = retry ? Math.min(retry.wait * 2, longestRetry) : firstRetry;
      retries.set(key, { wait, timer: setTimeout(() => retryFailedSave(key), wait) });
    }
  } else {
    refusedSaves.delete(key);
    retries.delete(key);
    if (!failedSaves.delete(key)) return;
  }
  if (retries.size) window.addEventListener("online", retryAll);
  else window.removeEventListener("online", retryAll);
  guardLeaving();
  failureListeners.forEach(listener => listener());
}

/**
 * Drawings that `copy` refused as they came from elsewhere, as from the tab on signing in. The review opens with them
 * and says why they are not saved, as it does for its own saves.
 */
export function keepUnsavedDrawings(copy: WorkCopy, saved: Drawing[], drawings: Drawing[], error: unknown) {
  const key = copyKey(copy);
  drawingStates.set(key, { copy, synced: saved, latest: drawings, revision: 0, unanswered: [] });
  setFailedSave(key, failedWords(error), refusedForGood(error));
}

/** Forgets what this page made in a copy and could not save yet: it is never sent, there or anywhere else. */
function forgetCopy(key: string) {
  setFailedSave(key);
  drawingStates.delete(key);
  guardLeaving();
}

// Taken out of someone else's shared game, or someone else signed in: what could not be saved is dropped.
onCopyClosed((copy) => forgetCopy(copyKey(copy)));
beforeSignOut(() => {
  retryAll();
  return Promise.allSettled(pendingSaves.values());
});

// The tabs' lock on one copy's drawings. The person's own keeps the name it always had, so tabs opened before still share it.
const lockName = ({ gameId, room }: WorkCopy) => `team-scouter-drawings:${room === null ? gameId : `room:${room}`}`;

async function flushSaves(key: string, state: DrawingState) {
  let revision: number;
  do {
    revision = state.revision;
    function save() {
      revision = state.revision;
      return saveOver(key, state);
    }
    try {
      if (navigator.locks) await navigator.locks.request(lockName(state.copy), save);
      else await save();
      if (state.revision === revision) setFailedSave(key);
    } catch (error) {
      if (isCopyClosed(state.copy)) {
        forgetCopy(key);
        break;
      }
      if (state.revision === revision) {
        setFailedSave(key, failedWords(error), refusedForGood(error));
      }
    }
    // Edits made during the save can all go in the next full document.
  } while (state.revision !== revision);
  pendingSaves.delete(key);
  guardLeaving();
}

function startSaving(key: string, state: DrawingState) {
  if (!pendingSaves.has(key)) pendingSaves.set(key, Promise.resolve().then(() => flushSaves(key, state)));
}

function queueSave(key: string, drawings: Drawing[]) {
  const state = drawingStates.get(key);
  if (!state) return;
  state.latest = drawings;
  state.revision++;
  startSaving(key, state);
  setFailedSave(key);
  guardLeaving();
}

/**
 * Tries a save that failed for now again, with the latest drawings, and says whether it did. The message stays until
 * the save goes in. A save already under way reads the saved drawings itself.
 */
function retryFailedSave(key: string) {
  const state = drawingStates.get(key);
  if (!state || !failedSaves.has(key) || refusedSaves.has(key)) return false;
  clearTimeout(retries.get(key)?.timer);
  startSaving(key, state);
  return true;
}

/**
 * Changed to Can view: what was drawn before is sent if the service still takes it. What it doesn't, or what could
 * not be sent, gives way to the saved drawings and is never sent later. Returns those drawings, or null when nothing
 * was dropped.
 */
async function viewOnly(key: string) {
  await waitForSaves(key);
  if (!failedSaves.has(key)) return null;
  if (retryFailedSave(key)) await waitForSaves(key);
  const state = drawingStates.get(key);
  if (!state || !failedSaves.has(key)) return null;
  setFailedSave(key);
  const saved = await readSaved(state.copy).then(({ drawings }) => drawings, () => state.synced);
  Object.assign(state, { synced: saved, latest: saved, unanswered: [] });
  return saved;
}

/** Reads the saved drawings again now and merges them in, as on focus: someone else in a shared game saved them. */
async function refreshDrawings(key: string) {
  await Promise.all([...refreshListeners.get(key) ?? []].map(refresh => refresh()));
}

/**
 * Reads the saved drawings again and merges them in: someone else in a shared game saved them, or the connection is
 * back. A save of this page's that failed for now goes out instead, and merges them in as it saves. Each copy of the
 * game this page has catches up with its own saved drawings. Without `resend`, a failed save keeps to its own waits.
 */
export async function catchUpDrawings(gameId: string, resend = true) {
  for (const read of firstReads.values()) if (read.gameId === gameId) read.again = true;
  const keys = [...drawingStates].filter(([, state]) => state.copy.gameId === gameId).map(([key]) => key);
  await Promise.all(keys.map(async (key) => {
    if (resend) retryFailedSave(key);
    // A save on its way can have read, or even saved, before theirs: the drawings are read again once it is done.
    await waitForSaves(key);
    await refreshDrawings(key);
  }));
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
  // The copy these drawings are made in. Every save of them goes there, or nowhere.
  const copy = useWorkCopy(gameId);
  const copyId = copyKey(copy);
  const editable = useRef(canEdit);
  // Drawings that could not be saved gave way to the saved ones, as the person can only view now.
  const [dropped, setDropped] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const load = useCallback(async (signal: AbortSignal) => {
    void attempt; // Give useApi a new request identity on retry.
    const { drawings, dropped: unsent } = await loadDrawings(copy, editable.current, signal);
    if (unsent) setDropped(true);
    return drawings;
  }, [copy, attempt]);
  const { data, error, loading } = useApi(load);
  const [history, setHistory] = useState<History>();
  const saveError = useSyncExternalStore(watchFailures, () => failedSaves.get(copyId)) ?? null;
  const [tool, setTool] = useState<Tool>("Move");
  const [colour, setColour] = useState<Colour>("White");
  const [size, setSize] = useState<Size>("Medium");
  const [markerLabel, setMarkerLabel] = useState("");
  // Map text being typed, with its words. They are kept here, so they come back when the tools do, as after Can view.
  const [text, setText] = useState<{ point: GamePoint; place: string | null; before: Drawing[]; words: string } | null>(null);
  useConfirmLeave(Boolean(text?.words.trim()));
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
    const state = drawingStates.get(copyId);
    if (data == null || !state) return;
    let reload: AbortController | undefined;
    let left = false;
    const readAgain = async () => {
      if (document.visibilityState === "hidden" || pendingSaves.has(copyId) || failedSaves.has(copyId)) return;
      const controller = new AbortController();
      reload = controller;
      const revision = state.revision;
      await readSaved(state.copy, controller.signal).then(({ drawings: saved }) => {
        if (controller.signal.aborted || state.revision !== revision || sameDrawings(state.synced, saved)) return;
        const base = state.synced;
        state.synced = saved;
        rebase(copyId, state, base, saved);
      }, () => {}); // A failed reload keeps the drawings on screen; a later save reports any problem.
    };
    // One read at a time, made again when asked for meanwhile. Each new one stopping the one before, none would come in
    // while someone draws faster than the service answers.
    let asked = false;
    let reading: Promise<void> | null = null;
    const refresh = async () => {
      asked = true;
      reading ??= (async () => {
        try {
          while (asked && !left) {
            asked = false;
            await readAgain();
          }
        } finally {
          reading = null;
        }
      })();
      await reading;
    };
    // Every Undo and Redo step takes the other tab's changes, so none brings back a drawing it erased.
    const applyRebase: Rebase = (base, theirs) => {
      const merge = (snapshot: Drawing[]) => mergeDrawings(base, snapshot, theirs);
      const mergeStep = ({ before, after }: Step) => ({ before: merge(before), after: merge(after) });
      setHistory(shown => ({
        present: merge(shown?.present ?? data),
        steps: Object.fromEntries(Object.entries(shown?.steps ?? {}).map(([at, { past, future }]) =>
          [at, { past: past.map(mergeStep), future: future.map(mergeStep) }])),
      }));
    };
    const listeners = rebaseListeners.get(copyId) ?? new Set<Rebase>();
    listeners.add(applyRebase);
    rebaseListeners.set(copyId, listeners);
    const refreshers = refreshListeners.get(copyId) ?? new Set<() => Promise<void>>();
    refreshers.add(refresh);
    refreshListeners.set(copyId, refreshers);
    const onFocus = () => {
      if (document.visibilityState === "visible" && !retryFailedSave(copyId)) void refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    if (openedBehind.delete(copyId)) void refresh();
    return () => {
      left = true;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      listeners.delete(applyRebase);
      if (!listeners.size) rebaseListeners.delete(copyId);
      refreshers.delete(refresh);
      if (!refreshers.size) refreshListeners.delete(copyId);
      reload?.abort();
    };
  }, [copyId, data]);

  // Given Can view, what could not be saved gives way to the saved drawings, with a short line that says so. The
  // steps go with it, so nothing refused is sent once editing is back.
  useEffect(() => {
    const could = editable.current;
    editable.current = canEdit;
    if (canEdit) {
      if (!could) setDropped(false);
      return;
    }
    if (!could) return;
    // Put right even when editing is back meanwhile, so the page never keeps what it will not send.
    void viewOnly(copyId).then((saved) => {
      if (!saved) return;
      setHistory({ present: saved, steps: {} });
      setDropped(!editable.current);
    });
  }, [canEdit, copyId]);

  function update(next: History) {
    setErasedNote("");
    setDropped(false);
    setHistory(next);
    queueSave(copyId, next.present);
  }

  // A gesture that began before another tab's change arrived puts its own change on top of what the
  // map shows now, so that change stays. Where both changed one drawing, the gesture wins. `drawings` and `from` are
  // the drawings at the place where the gesture began, even if we followed someone elsewhere in the meantime.
  function commit(drawings: Drawing[], from = shown, at = place) {
    if (!enabled || drawings === from) return;
    const here = at === place ? shown : all.filter(drawing => shownAt(drawing, at));
    const next = from === here ? drawings : mergeDrawings(from, drawings, here);
    const present = withPlaceShown(all, next, at);
    const atKey = at ?? everywhere;
    const { past } = current.steps[atKey] ?? noSteps;
    update({
      present,
      steps: { ...current.steps, [atKey]: { past: [...past, { before: all, after: present }].slice(-historyLimit), future: [] } },
    });
  }

  // Undo and Redo take back or make again only what the step changed here, and leave everything else as it is now,
  // also a drawing from before places that another place changed since.
  function undo() {
    const step = steps.past.at(-1);
    if (!enabled || !step) return;
    update({
      present: withChange(all, step.after, step.before),
      steps: { ...current.steps, [key]: { past: steps.past.slice(0, -1), future: [step, ...steps.future] } },
    });
  }

  function redo() {
    const [step, ...future] = steps.future;
    if (!enabled || !step) return;
    update({
      present: withChange(all, step.before, step.after),
      steps: { ...current.steps, [key]: { past: [...steps.past, step], future } },
    });
  }

  function select(next: Tool, label?: string) {
    setTool(next);
    setTextPoint(null);
    setMarkerLabel(isMarker(next) ? label?.trim() || next : "");
  }

  function setTextPoint(point: GamePoint | null) {
    // Another spot clicked while typing takes the words along.
    setText(typing => point && { point, place, before: shown, words: typing?.words ?? "" });
  }

  function submitText(value: string) {
    const label = value.trim();
    if (text && label) {
      const { point, before, place } = text;
      commit([...before, { id: crypto.randomUUID(), kind: "Text", points: [point], colour, size, label }], before, place);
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
    textPoint: text?.point, textWords: text?.words ?? "", setTextPoint, submitText,
    setTextWords: (words: string) => setText(typing => typing && { ...typing, words }), onKeyDown, commit, undo,
    carry, erasedNote,
    hasDrawing: (id: string) => all.some(drawing => drawing.id === id),
    setCarry: (next: Carry) => {
      if (next) setErasedNote("");
      setCarry(next);
    },
    // A drawing dropped on the erase area is a normal change, so Undo brings it back.
    eraseCarried: (drawings: Drawing[], from: Drawing[], erased: Drawing, at: string | null) => {
      commit(drawings, from, at);
      setErasedNote(`Erased ${describeDrawing(erased)}. Undo brings it back.`);
    },
    canUndo: steps.past.length > 0,
    clear: () => { if (shown.length) commit([]); },
    loading, error, retryLoad: () => setAttempt(value => value + 1),
    saveError, retrySave: () => { if (canEdit) queueSave(copyId, all); },
    // Shown to someone who can only view now, whose last drawings could not be saved (`viewOnly`).
    dropped: dropped && !canEdit,
  };
}

export type DrawingEditor = ReturnType<typeof useDrawingEditor>;
