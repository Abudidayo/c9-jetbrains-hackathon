import { useEffect, useRef, useState } from "react";
import { askLittleHomie, isHosted, type Answer, type AskRequest } from "../../api/client";

type Answered = { state: "answered"; answer: Answer; request: AskRequest };
export type Reply =
  | { state: "asking" }
  | Answered
  /** `before` is the answer the coach already had, when asking the same question again failed. */
  | { state: "failed"; message: string; request: AskRequest; before?: Answered };
type Replies = Readonly<Record<string, Reply>>;
type Asked = { text: string; asked_at: string };

// Each game's answers stay with this tab. The saved questions never hold one (docs/API_CONTRACT.md, "Coach work").
const kept = new Map<string, Replies>();
const left = new DOMException("The coach left the review.", "AbortError");
const keyOf = ({ text, asked_at }: Asked) => `${asked_at} ${text}`;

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
    if (running.current || isHosted()) return;
    const controller = new AbortController();
    running.current = controller;
    const key = keyOf(question);
    const last = replies[key];
    const before = last?.state === "answered" ? last : last?.state === "failed" ? last.before : undefined;
    setLatest(null);
    setReplies(now => ({ ...now, [key]: { state: "asking" } }));
    let reply: Exclude<Reply, { state: "asking" }>;
    try {
      reply = { state: "answered", answer: await askLittleHomie(gameId, request, controller.signal), request };
    } catch (cause) {
      reply = { state: "failed", message: cause instanceof Error ? cause.message : "Little homie could not answer.", request, before };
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
  };
}
