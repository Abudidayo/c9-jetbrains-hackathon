import { useEffect, useRef, useState } from "react";
import { ApiError, askLittleHomie, isHosted, personLeftEvent, type Answer, type AskRequest } from "../../api/client";

type Answered = { state: "answered"; answer: Answer; request: AskRequest };
export type Reply =
  | { state: "asking" }
  | Answered
  /** `before` is the answer the coach already had, when asking the same question again failed. */
  | { state: "failed"; message: string; request: AskRequest; before?: Answered; limited?: boolean }
  /** Hosted sample site only: a judge has to sign in first. `refused` says why the login that asked can't. */
  | { state: "signed-out"; refused?: string; request: AskRequest; before?: Answered };
type Replies = Readonly<Record<string, Reply>>;
type Asked = { text: string; asked_at: string };

// Each game's answers stay with this tab. The saved questions never hold one (docs/API_CONTRACT.md, "Coach work").
const kept = new Map<string, Replies>();
window.addEventListener(personLeftEvent, () => kept.clear());
const left = new DOMException("The coach left the review.", "AbortError");
/**
 * Whether someone just signed in at a question of this game and the review starts again for them, as they aren't who was
 * here before: the question is asked once it is open again.
 */
export const waitsToAsk = (gameId: string) => Object.values(kept.get(gameId) ?? {}).some(({ state }) => state === "signed-out");
const keyOf = ({ text, asked_at }: Asked) => `${asked_at} ${text}`;

function failure(cause: unknown, request: AskRequest): Exclude<Reply, { state: "asking" } | Answered> {
  // In the coach's own app the whole page is behind sign-in, so only the hosted site asks for it here.
  if (isHosted() && cause instanceof ApiError && cause.fromService) {
    if (cause.status === 401) return { state: "signed-out", request };
    if (cause.status === 403) return { state: "signed-out", refused: cause.message, request };
    if (cause.status === 429) return { state: "failed", message: cause.message, request, limited: true };
    // The route is there only once the site is set up for questions. A game that isn't found has its own words.
    if (cause.status === 404 && cause.message === "Not Found") {
      return { state: "failed", message: "Little homie can't answer questions yet.", request };
    }
  }
  return { state: "failed", message: cause instanceof Error ? cause.message : "Little homie could not answer.", request };
}

/**
 * Little homie's answers to this game's questions, one question at a time. Leaving the review stops the one running,
 * which can be tried again when the coach comes back.
 */
export function useAnswers(gameId: string) {
  const [replies, setReplies] = useState<Replies>(() => kept.get(gameId) ?? {});
  const [latest, setLatest] = useState<Answer | null>(null);
  const running = useRef<AbortController | null>(null);

  function stop(reason?: DOMException) {
    running.current?.abort(reason);
    running.current = null;
  }
  useEffect(() => () => stop(left), []);

  async function send(question: Asked, request: AskRequest) {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    const key = keyOf(question);
    const last = replies[key];
    const before = last?.state === "answered" ? last : last && last.state !== "asking" ? last.before : undefined;
    setLatest(null);
    const { [key]: waiting, ...others } = kept.get(gameId) ?? {};
    if (waiting?.state === "signed-out") kept.set(gameId, others);
    // One sign-in form at a time: a question left at an earlier one can be tried again instead.
    setReplies(now => ({
      ...Object.fromEntries(Object.entries(now).map(([asked, reply]) => [asked, reply.state === "signed-out"
        ? { state: "failed", message: reply.before ? "This answer wasn't counted again." : "This question wasn't asked.",
          request: reply.request, before: reply.before } : reply])),
      [key]: { state: "asking" },
    }));
    let reply: Reply;
    try {
      reply = { state: "answered", answer: await askLittleHomie(gameId, request, controller.signal), request };
    } catch (cause) {
      reply = { ...failure(cause, request), before };
    }
    if (controller.signal.reason === left) {
      kept.set(gameId, { ...kept.get(gameId), [key]: { state: "failed", message: "You left before little homie answered.", request, before } });
    }
    if (controller.signal.aborted) return;
    running.current = null;
    setReplies(now => ({ ...now, [key]: reply }));
    if (reply.state === "answered") {
      kept.set(gameId, { ...kept.get(gameId), [key]: reply });
      setLatest(reply.answer);
    }
  }

  return {
    asking: Object.values(replies).some(({ state }) => state === "asking"),
    /** The answer that came last since the review was opened. */
    latest,
    replyTo: (question: Asked): Reply | undefined => replies[keyOf(question)],
    send,
    clear: () => {
      stop();
      kept.delete(gameId);
      setReplies({});
      setLatest(null);
    },
    /**
     * Someone else may be here now, so every answer goes. When they signed in at a question that was waiting for it,
     * that question stays and is asked for them. Says which questions stay.
     */
    forget: (signedIn: boolean) => {
      stop();
      const waiting = signedIn ? Object.entries(replies).filter(([, { state }]) => state === "signed-out") : [];
      const stays = Object.fromEntries(waiting.map(([key, reply]) => [key, { ...reply, before: undefined }]));
      setReplies(stays);
      if (waiting.length) kept.set(gameId, stays);
      setLatest(null);
      const stay = new Set(waiting.map(([key]) => key));
      return (question: Asked) => stay.has(keyOf(question));
    },
  };
}
