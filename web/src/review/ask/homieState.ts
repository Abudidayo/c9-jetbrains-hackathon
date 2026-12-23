import type { Answer } from "../../api/client";
import type { HomieState } from "../littleHomie/art";

/**
 * What little homie is doing in the conversation (docs/research/assistant-harness.md, section 10). Drawing and writing
 * happen on the map, so they are never told from here.
 */
export function homieState({ asksSoon, asking, answer, revealed }: {
  /** The coach is typing a question or highlighting something to ask about. */
  asksSoon: boolean;
  asking: boolean;
  /** The answer that came last, or null when there is none since the review was opened. */
  answer: Answer | null;
  /** How many of its facts are shown so far. All of them when left out. */
  revealed?: number;
}): Exclude<HomieState, "drawing" | "writing"> {
  if (asking) return "thinking";
  if (answer?.claims && revealed !== undefined && revealed < answer.claims.length) return "talking";
  if (asksSoon) return "listening";
  if (!answer) return "idle";
  return answer.options?.length ? "done" : "unsure";
}
