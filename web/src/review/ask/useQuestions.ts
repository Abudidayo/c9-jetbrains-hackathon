import { useCallback, useState, useSyncExternalStore } from "react";
import { getGameWork, isNothingSaved, saveGameWork } from "../../api/client";
import type { components } from "../../api/schema";
import { useApi } from "../../api/useApi";

export const questionLimit = 500;

type Question = { text: string; asked_at: string };
type QuestionsDocument = components["schemas"]["WorkDocument"] & { content: Question[] };
type LoadedQuestions = { questions: Question[]; unreadable?: true };

type SaveQueue = {
  documents: QuestionsDocument[];
  pending?: Promise<void>;
  error?: string;
};

// Keep unfinished saves with the game, even if the coach leaves the review.
const saves = new Map<string, SaveQueue>();
const listeners = new Set<() => void>();

// As with drawings, a question still waiting to be saved, or whose save failed, is lost if the page
// closes, so the browser asks first.
function confirmLeave(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true; // Older browsers only ask when this is set.
}

function guardLeaving() {
  if (saves.size) window.addEventListener("beforeunload", confirmLeave);
  else window.removeEventListener("beforeunload", confirmLeave);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) && Number.isFinite(Date.parse(value));
}

function isQuestion(value: unknown): value is Question {
  return typeof value === "object" && value !== null && "text" in value && "asked_at" in value
    && typeof value.text === "string" && Boolean(value.text.trim()) && value.text.length <= questionLimit
    && isTimestamp(value.asked_at);
}

function readQuestions(document: unknown): LoadedQuestions {
  if (typeof document === "object" && document !== null
    && "schema_version" in document && document.schema_version === 1
    && "updated_at" in document && isTimestamp(document.updated_at)
    && "content" in document && Array.isArray(document.content) && document.content.every(isQuestion)) {
    return { questions: document.content };
  }
  return { questions: [], unreadable: true };
}

async function loadQuestions(gameId: string, signal: AbortSignal): Promise<LoadedQuestions> {
  // A review reopened during a save needs the saved version, or the unsaved questions if the save failed.
  let pending: Promise<void> | undefined;
  do {
    pending = saves.get(gameId)?.pending;
    await pending;
    signal.throwIfAborted();
  } while (pending);
  const latest = saves.get(gameId)?.documents.at(-1);
  if (latest) return { questions: latest.content };
  try {
    return readQuestions(await getGameWork(gameId, "questions", signal));
  } catch (error) {
    if (isNothingSaved(error)) return { questions: [] };
    throw error;
  }
}

async function flushSaves(gameId: string, queue: SaveQueue) {
  try {
    // A failed replacement stays at the front so Retry sends it before later edits.
    while (queue.documents.length > 0) {
      await saveGameWork(gameId, "questions", queue.documents[0]);
      queue.documents.shift();
    }
    saves.delete(gameId);
  } catch (error) {
    queue.error = error instanceof Error ? error.message : "Could not reach the local match service.";
  } finally {
    queue.pending = undefined;
    guardLeaving();
    listeners.forEach(listener => listener());
  }
}

function startSaving(gameId: string, queue: SaveQueue) {
  if (queue.pending) return;
  queue.error = undefined;
  queue.pending = Promise.resolve().then(() => flushSaves(gameId, queue));
  listeners.forEach(listener => listener());
}

export function useQuestions(gameId: string) {
  const [attempt, setAttempt] = useState(0);
  const load = useCallback((signal: AbortSignal) => {
    void attempt; // Give useApi a new request identity on retry.
    return loadQuestions(gameId, signal);
  }, [gameId, attempt]);
  const { data, error, loading } = useApi(load);
  const [edited, setEdited] = useState<Question[]>();
  const questions = edited ?? data?.questions ?? [];
  const unreadable = edited === undefined && Boolean(data?.unreadable);
  const canAsk = data !== null && !unreadable;
  const saveError = useSyncExternalStore(subscribe, () => saves.get(gameId)?.error);

  function save(content: Question[]) {
    setEdited(content);
    const queue = saves.get(gameId) ?? { documents: [] };
    queue.documents.push({ schema_version: 1, updated_at: new Date().toISOString(), content });
    saves.set(gameId, queue);
    guardLeaving();
    if (!queue.error) startSaving(gameId, queue);
  }

  function ask(text: string) {
    if (!canAsk || !text || text.length > questionLimit) return;
    save([...questions, { text, asked_at: new Date().toISOString() }]);
  }

  return {
    questions, loading, error, unreadable, canAsk, saveError, ask,
    reset: () => { if (data !== null) save([]); },
    retryLoad: () => setAttempt(value => value + 1),
    retrySave: () => {
      const queue = saves.get(gameId);
      if (queue) startSaving(gameId, queue);
    },
  };
}
