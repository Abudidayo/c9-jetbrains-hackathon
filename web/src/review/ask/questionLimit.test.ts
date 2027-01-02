import { expect, it } from "vitest";
import { questionLimit, typedWithinQuestionLimit } from "./useQuestions";

// An invented question of exactly 500 characters, four of them emoji of two UTF-16 units each.
const full = "📍 A Main. 📍 B Site. 📍 Market. 📍 Spawn. ".padEnd(486, ".") + " Should we push B?";

it("keeps a full question as it was when more is typed at its start, with the caret where it was", () => {
  expect(Array.from(full)).toHaveLength(questionLimit);
  expect(typedWithinQuestionLimit(full, "C" + full, 1)).toEqual({ text: full, caret: 0 });
  expect(typedWithinQuestionLimit(full, "Coach, " + full, 7)).toEqual({ text: full, caret: 0 });
});

it("keeps a full question as it was when more is typed in its middle or at its end", () => {
  const middle = full.indexOf("Should");
  expect(typedWithinQuestionLimit(full, full.slice(0, middle) + "now " + full.slice(middle), middle + 4))
    .toEqual({ text: full, caret: middle });
  expect(typedWithinQuestionLimit(full, full + "!", full.length + 1)).toEqual({ text: full, caret: full.length });
});

it("lets in only as much of a paste as fits, counting an emoji as one character as the service does", () => {
  const short = full.slice(0, -3);
  expect(Array.from(short)).toHaveLength(questionLimit - 3);
  expect(typedWithinQuestionLimit(short, "📍📍📍📍" + short, 8)).toEqual({ text: "📍📍📍" + short, caret: 6 });
});

it("puts in a paste over a selection as far as it fits", () => {
  const replaced = full.slice(0, 2) + "Here: A Main." + full.slice(10);
  expect(typedWithinQuestionLimit(full, replaced, 15)).toEqual({ text: full.slice(0, 2) + "Here: A " + full.slice(10), caret: 10 });
});

it("never keeps half an emoji when a new one is typed next to one", () => {
  const text = "📍" + full.slice(2);
  const typed = typedWithinQuestionLimit(text, "📌" + text, 2);
  expect(typed).toEqual({ text, caret: 0 });
});

it("takes whatever fits the limit as it is", () => {
  expect(typedWithinQuestionLimit("Hold", "Hold B", 6)).toEqual({ text: "Hold B", caret: 6 });
  expect(typedWithinQuestionLimit(full, full.slice(1), 0)).toEqual({ text: full.slice(1), caret: 0 });
});
