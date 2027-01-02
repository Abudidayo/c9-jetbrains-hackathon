import { useCallback, useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import {
  ApiError, getGameWork, isNothingSaved, isUnreadableWork, personLeftEvent, saveGameWork, type AskRequest, type PersonLeft,
} from "../../api/client";
import { useApi } from "../../api/useApi";
import type { Highlight } from "./highlight";
import { homieState } from "./homieState";
import { useAnswers, waitsToAsk } from "./useAnswers";

export const questionLimit = 500;

/** A question's length as the service counts it: an emoji is one character, as a letter is. */
export const questionLength = (text: string) => Array.from(text).length;

/**
 * What a question field keeps when something is typed or pasted into it, `caret` being where it ends. As in a field with
 * a limit, what was there stays and only as much of the new text as fits goes in, counted as the service counts: an
 * emoji is one character, where `maxLength` would count two. Returns the text and where the caret goes.
 */
export function typedWithinQuestionLimit(before: string, after: string, caret: number | null) {
  if (questionLength(after) <= questionLimit) return { text: after, caret: caret ?? after.length };
  const end = caret ?? after.length;
  const kept = after.slice(end);
  // What is the same at the start, up to the caret and short of what is kept after it, never half an emoji.
  let start = 0;
  const most = Math.min(end, before.length - kept.length);
  while (start < most && before[start] === after[start]) start += 1;
  if (start > 0 && /[\uD800-\uDBFF]/.test(after[start - 1])) start -= 1;
  const room = questionLimit - questionLength(after.slice(0, start)) - questionLength(kept);
  const typed = Array.from(after.slice(start, end)).slice(0, Math.max(0, room)).join("");
  return { text: after.slice(0, start) + typed + kept, caret: start + typed.length };
}

/** A question field's new text, kept within the limit in the field itself so that its caret stays where it was. */
export function questionTyped(field: HTMLInputElement, before: string) {
  const { text, caret } = typedWithinQuestionLimit(before, field.value, field.selectionEnd);
  if (text !== field.value) {
    field.value = text;
    field.setSelectionRange(caret, caret);
  }
  return text;
}
const questionsVersion = 1;

/**
 * A question as saved. `highlight` is what the coach highlighted with the pencil when asking (a `Highlight`); it is
 * kept as it was read, so a highlight this version can't show is still saved back unchanged.
 */
export type Question = { text: string; asked_at: string; highlight?: unknown };
/** What a question is sent with: the coach's team, the highlighted places and what the review shows. */
export type AskAbout = Omit<AskRequest, "question">;
type View = { questions: Question[]; unreadable: boolean; startOver: boolean; saveError?: string };
type Conversation = {
  /** The saved list as this tab last read or wrote it, or null when it could not be read. */
  synced: Question[] | null;
  latest: Question[];
  /** Every question asked in this tab, so one the coach cleared never comes back from a save whose answer was lost. */
  askedHere: Question[];
  /** Counts the coach's changes, so a question asked during a save goes in the next one. */
  revision: number;
  unreadable: boolean;
  /** A save found that the saved list could not be read, so New question may replace it. */
  unreadableFound: boolean;
  /** The coach chose New question over a saved list that could not be read, so it may be replaced. */
  replace: boolean;
  pending?: Promise<void>;
  error?: string;
  view: View;
};

// Each game's questions stay with this tab, so a review reopened during a save, or after one failed, shows the
// coach's latest questions.
const conversations = new Map<string, Conversation>();
const listeners = new Set<() => void>();
const unreadable = Symbol("unreadable");
// Little homie stays private: nobody finds what someone before them asked.
window.addEventListener(personLeftEvent, () => {
  conversations.clear();
  guardLeaving();
});
const notReplaced = "The saved questions for this game could not be read, so they were not replaced. Your latest changes are not saved yet.";
const startOver = `${notReplaced} To start a new list in their place, choose New question.`;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function update(conversation: Conversation) {
  conversation.view = {
    questions: conversation.latest, unreadable: conversation.unreadable, startOver: conversation.unreadableFound,
    saveError: conversation.error,
  };
  listeners.forEach(listener => listener());
}

// As with drawings, a question still waiting to be saved, or whose save failed, is lost if the page
// closes, so the browser asks first.
function confirmLeave(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true; // Older browsers only ask when this is set.
}

function guardLeaving() {
  if ([...conversations.values()].some(({ pending, error }) => pending || error)) window.addEventListener("beforeunload", confirmLeave);
  else window.removeEventListener("beforeunload", confirmLeave);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) && Number.isFinite(Date.parse(value));
}

function isQuestion(value: unknown): value is Question {
  return typeof value === "object" && value !== null && "text" in value && "asked_at" in value
    && typeof value.text === "string" && Boolean(value.text.trim()) && questionLength(value.text) <= questionLimit
    && isTimestamp(value.asked_at);
}

function readQuestions(document: unknown) {
  return typeof document === "object" && document !== null
    && "schema_version" in document && document.schema_version === questionsVersion
    && "updated_at" in document && isTimestamp(document.updated_at)
    && "content" in document && Array.isArray(document.content) && document.content.every(isQuestion)
    ? document.content
    : null;
}

async function readSaved(gameId: string, signal?: AbortSignal): Promise<Question[] | typeof unreadable> {
  try {
    return readQuestions(await getGameWork(gameId, "questions", signal)) ?? unreadable;
  } catch (error) {
    if (isNothingSaved(error)) return [];
    // A file that is there but isn't valid can only be started over, never retried into shape.
    if (isUnreadableWork(error)) return unreadable;
    throw error;
  }
}

const same = (a: Question, b: Question) => a.asked_at === b.asked_at && a.text === b.text;
const has = (list: Question[], question: Question) => list.some(item => same(item, question));
const sameQuestions = (a: Question[], b: Question[]) => a.length === b.length && a.every((question, index) => same(question, b[index]));

// Another tab's questions stay, and so does each question this tab asked. Only the questions this tab cleared
// with New question go: ones it had seen saved, and ones it asked itself. The list stays in the order the
// questions were asked.
function mergeQuestions(base: Question[], mine: Question[], theirs: Question[], askedHere: Question[]) {
  const kept = theirs.filter(question => has(mine, question) || !(has(base, question) || has(askedHere, question)));
  const asked = mine.filter(question => !has(base, question) && !has(kept, question));
  return [...kept, ...asked].sort((a, b) => Date.parse(a.asked_at) - Date.parse(b.asked_at));
}

async function loadQuestions(gameId: string, signal: AbortSignal) {
  // A review reopened during a save reads after it, and one whose save failed keeps the unsaved questions.
  // Waiting at least once also lets a load that is cancelled straight away stop before it reads.
  do {
    await conversations.get(gameId)?.pending;
    signal.throwIfAborted();
  } while (conversations.get(gameId)?.pending);
  if (conversations.get(gameId)?.error) return true;
  const saved = await readSaved(gameId, signal);
  signal.throwIfAborted();
  openConversation(gameId, saved);
  return true;
}

function openConversation(gameId: string, saved: Question[] | typeof unreadable) {
  const questions = saved === unreadable ? [] : saved;
  const conversation: Conversation = {
    synced: saved === unreadable ? null : saved, latest: questions, askedHere: [], revision: 0,
    unreadable: saved === unreadable, unreadableFound: false, replace: false,
    view: { questions, unreadable: saved === unreadable, startOver: false },
  };
  conversations.set(gameId, conversation);
  update(conversation);
  return conversation;
}

// The caller holds the tab lock through the read and the write, so another tab of this browser saves before or after.
async function saveOver(gameId: string, conversation: Conversation) {
  const theirs = await readSaved(gameId).catch((cause: unknown) => {
    // Without the saved list this save could drop questions it never saw, so nothing is written. A service that
    // can't be reached, or a sign-in that ended, keeps its own message.
    if (cause instanceof ApiError && (cause.status === null || cause.status === 401 || cause.status === 502)) throw cause;
    throw new Error(notReplaced, { cause });
  });
  // Signing out drops this conversation even if the read was already on its way.
  if (conversations.get(gameId) !== conversation) return;
  if (theirs === unreadable && !conversation.replace) {
    // As when the list can't be read on opening, only the coach's New question replaces it.
    conversation.unreadableFound = true;
    throw new Error(startOver);
  }
  const content = theirs === unreadable
    ? conversation.latest
    : mergeQuestions(conversation.synced ?? [], conversation.latest, theirs, conversation.askedHere);
  // What the read found counts as seen even if the write fails, so a question the coach then clears stays cleared.
  if (theirs !== unreadable) conversation.synced = theirs;
  if (!sameQuestions(content, conversation.latest)) {
    conversation.latest = content;
    update(conversation);
  }
  await saveGameWork(gameId, "questions", { schema_version: questionsVersion, updated_at: new Date().toISOString(), content });
  conversation.synced = content;
  conversation.unreadableFound = false;
  conversation.replace = false;
}

async function flushSaves(gameId: string, conversation: Conversation) {
  try {
    let revision: number;
    do {
      revision = conversation.revision;
      const save = () => saveOver(gameId, conversation);
      if (navigator.locks) await navigator.locks.request(`team-scouter-questions:${gameId}`, save);
      else await save();
    } while (conversation.revision !== revision);
  } catch (error) {
    conversation.error = error instanceof Error ? error.message : "Could not reach the local match service.";
  } finally {
    conversation.pending = undefined;
    update(conversation);
    guardLeaving();
  }
}

function startSaving(gameId: string, conversation: Conversation) {
  if (conversation.pending) return;
  conversation.error = undefined;
  conversation.pending = Promise.resolve().then(() => flushSaves(gameId, conversation));
  update(conversation);
  guardLeaving();
}

function queueSave(gameId: string, conversation: Conversation) {
  conversation.revision++;
  update(conversation);
  // After a failed save, later questions wait for Try again.
  if (!conversation.error) startSaving(gameId, conversation);
}

export function useQuestions(gameId: string) {
  const [attempt, setAttempt] = useState(0);
  const load = useCallback((signal: AbortSignal) => {
    void attempt; // Give useApi a new request identity on retry.
    return loadQuestions(gameId, signal);
  }, [gameId, attempt]);
  const { data, error, loading } = useApi(load);
  const view = useSyncExternalStore(subscribe, () => conversations.get(gameId)?.view);
  const shown = data ? view : undefined;
  const canAsk = Boolean(shown && !shown.unreadable);
  const { asking, latest, replyTo, send, clear, forget } = useAnswers(gameId);

  // The open review starts empty for whoever is here next, but for a question they signed in to ask.
  const startAgain = useEffectEvent(({ detail: { signedIn } }: PersonLeft) => {
    const asked = (shown?.questions ?? []).filter(forget(signedIn));
    const conversation = openConversation(gameId, []);
    if (asked.length === 0) return;
    conversation.latest = asked;
    conversation.askedHere = asked;
    queueSave(gameId, conversation);
  });
  useEffect(() => {
    const left = (event: Event) => startAgain(event as PersonLeft);
    window.addEventListener(personLeftEvent, left);
    return () => window.removeEventListener(personLeftEvent, left);
  }, []);

  // Someone else signed in at a question and the review started again for them: the question gets its answer now.
  const [waits] = useState(() => waitsToAsk(gameId));
  const askWaiting = useEffectEvent(() => {
    for (const question of shown?.questions ?? []) {
      const reply = replyTo(question);
      if (reply?.state === "signed-out") void send(question, reply.request);
    }
  });
  useEffect(() => {
    if (waits && canAsk) askWaiting();
  }, [waits, canAsk]);

  return {
    questions: shown?.questions ?? [],
    loading,
    error,
    unreadable: Boolean(shown?.unreadable),
    /** A save found the saved list unreadable, so New question is offered even without a conversation. */
    startOver: Boolean(shown?.startOver),
    canAsk,
    /** Little homie is working on a question. The next one waits until it is done. */
    asking,
    /** The answer that came last since the review was opened, or null. */
    latest,
    /** What came of a question in this tab. Nothing for one asked on an earlier visit. */
    replyTo,
    /** What little homie is doing, with this many of the last answer's facts shown so far (all when left out). */
    homie: ({ revealed, asksSoon }: { revealed?: number; asksSoon: boolean }) =>
      homieState({ asksSoon, asking, answer: latest, revealed }),
    saveError: shown?.saveError,
    /** Asks a question, about what the coach highlighted, if anything. */
    ask: (text: string, highlight: Highlight | null, about: AskAbout) => {
      const conversation = conversations.get(gameId);
      if (!canAsk || asking || !conversation || !text || questionLength(text) > questionLimit) return;
      const question: Question = { text, asked_at: new Date().toISOString(), ...highlight ? { highlight } : {} };
      conversation.latest = [...conversation.latest, question];
      conversation.askedHere = [...conversation.askedHere, question];
      queueSave(gameId, conversation);
      void send(question, { ...about, question: text });
    },
    /** Asks a question that is in the list already once more, in its own place. */
    askAgain: (question: Question, about: AskAbout) => void send(question, { ...about, question: question.text }),
    reset: () => {
      const conversation = conversations.get(gameId);
      if (!shown || !conversation) return;
      // Starting over replaces a saved list that can't be read, whether that was found on opening or by a save.
      // A save that stopped on such a list then goes ahead without Try again.
      if (conversation.unreadable || conversation.unreadableFound) {
        conversation.unreadable = false;
        conversation.unreadableFound = false;
        conversation.replace = true;
        conversation.error = undefined;
      }
      conversation.latest = [];
      clear();
      queueSave(gameId, conversation);
    },
    retryLoad: () => setAttempt(value => value + 1),
    retrySave: () => {
      const conversation = conversations.get(gameId);
      if (conversation) startSaving(gameId, conversation);
    },
  };
}
