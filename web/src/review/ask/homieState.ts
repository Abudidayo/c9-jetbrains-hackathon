import type { Answer } from "../../api/client";

/** What little homie is doing, as its character shows it (docs/research/assistant-harness.md, section 10). */
export type HomieState = "idle" | "listening" | "thinking" | "talking" | "drawing" | "walking" | "done" | "unsure";

/** The state the conversation gives. Walking and drawing happen on the map, so they are never told from here. */
export function homieState({ typing, asking, answer, revealed }: {
  typing: boolean;
  asking: boolean;
  /** The answer that came last, or null when there is none since the review was opened. */
  answer: Answer | null;
  /** How many of its facts are shown so far. All of them when left out. */
  revealed?: number;
}): HomieState {
  if (asking) return "thinking";
  if (answer?.claims && revealed !== undefined && revealed < answer.claims.length) return "talking";
  if (typing) return "listening";
  if (!answer) return "idle";
  return answer.options?.length ? "done" : "unsure";
}
