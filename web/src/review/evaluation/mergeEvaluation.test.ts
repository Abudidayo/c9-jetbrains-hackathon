import { describe, expect, it } from "vitest";
import { mergeBlocks, mergeEvaluations } from "./mergeEvaluation";
import type { Evaluation, EvaluationBlock } from "./useEvaluation";

// Invented blocks, named by their ID and text.
const text = (id: string, words = id): EvaluationBlock => ({ id, kind: "text", text: words });
const ids = (blocks: EvaluationBlock[]) => blocks.map(block => block.kind === "snapshot" ? block.title : `${block.id}:${block.text}`);
const base = [text("a"), text("b"), text("c")];

describe("mergeBlocks", () => {
  it("keeps a change made on one side", () => {
    expect(ids(mergeBlocks(base, [text("a", "mine"), text("b"), text("c")], base))).toEqual(["a:mine", "b:b", "c:c"]);
    expect(ids(mergeBlocks(base, base, [text("a"), text("b", "theirs"), text("c")]))).toEqual(["a:a", "b:theirs", "c:c"]);
  });

  it("keeps both sides' changes to different blocks, and to the same one", () => {
    const mine = [text("a", "mine"), text("b", "mine too"), text("c")];
    const theirs = [text("a"), text("b", "theirs"), text("c", "theirs")];
    expect(ids(mergeBlocks(base, mine, theirs))).toEqual(["a:mine", "b:mine too theirs", "c:theirs"]);
  });

  it("keeps the words both typed in the same note, the same whichever side puts them together", () => {
    const first = [text("n", "First note")];
    const a = [text("n", "First note plus A words")];
    const b = [text("n", "First note plus B words")];
    expect(ids(mergeBlocks(first, a, b))).toEqual(["n:First note plus A words plus B words"]);
    expect(mergeBlocks(first, b, a)).toEqual(mergeBlocks(first, a, b));
  });

  it("keeps both sides' changes to a snapshot's title and note", () => {
    const snapshot = (title: string, note: string): EvaluationBlock =>
      ({ id: "s", kind: "snapshot", title, note, view: null, note_by_little_homie: false });
    const merged = mergeBlocks([snapshot("Retake", "Slow")], [snapshot("Retake B", "Slow")],
      [snapshot("Late retake", "Slow, then fast")]);
    expect(merged).toEqual([snapshot("Late retake B", "Slow, then fast")]);
  });

  it("keeps blocks added on both sides", () => {
    const mine = [...base, text("mine")];
    const theirs = [text("first"), ...base, text("theirs")];
    expect(ids(mergeBlocks(base, mine, theirs))).toEqual(["first:first", "a:a", "b:b", "c:c", "mine:mine", "theirs:theirs"]);
  });

  it("keeps a removed block removed when the other side only changed another", () => {
    expect(ids(mergeBlocks(base, [text("a"), text("c")], [text("a"), text("b"), text("c", "theirs")])))
      .toEqual(["a:a", "c:theirs"]);
    expect(ids(mergeBlocks(base, [text("a", "mine"), text("b"), text("c")], [text("b"), text("c")].slice(1))))
      .toEqual(["a:mine", "c:c"]);
  });

  it("brings a removed block back when the other side changed it", () => {
    expect(ids(mergeBlocks(base, [text("a"), text("c")], [text("a"), text("b", "theirs"), text("c")])))
      .toEqual(["a:a", "b:theirs", "c:c"]);
    expect(ids(mergeBlocks(base, [text("a"), text("b", "mine"), text("c")], [text("a"), text("c")])))
      .toEqual(["a:a", "b:mine", "c:c"]);
  });

  it("drops a block both sides removed", () => {
    expect(ids(mergeBlocks(base, [text("a"), text("c")], [text("a"), text("c", "theirs")]))).toEqual(["a:a", "c:theirs"]);
  });

  it("follows the order of whoever moved something", () => {
    const theirsMoved = [text("c"), text("a"), text("b")];
    expect(ids(mergeBlocks(base, [...base, text("mine")], theirsMoved))).toEqual(["c:c", "a:a", "b:b", "mine:mine"]);
    const mineMoved = [text("b"), text("a"), text("c")];
    expect(ids(mergeBlocks(base, mineMoved, [text("a"), text("b", "theirs"), text("c")])))
      .toEqual(["b:theirs", "a:a", "c:c"]);
    // Both moved: this page's order, the last one sent.
    expect(ids(mergeBlocks(base, mineMoved, theirsMoved))).toEqual(["b:b", "a:a", "c:c"]);
  });

  it("puts a block only the other side has after the block it follows there", () => {
    const theirs = [text("a"), text("new"), text("b"), text("c")];
    expect(ids(mergeBlocks(base, [text("c"), text("b"), text("a")], theirs))).toEqual(["c:c", "b:b", "a:a", "new:new"]);
    expect(ids(mergeBlocks([], [], [text("x"), text("y")]))).toEqual(["x:x", "y:y"]);
  });
});

describe("mergeEvaluations", () => {
  const saved = (changes: Partial<Evaluation> = {}): Evaluation => ({ title: "Plan", blocks: base, status: "In progress", ...changes });

  it("keeps the words both typed in the title", () => {
    const merged = mergeEvaluations(saved({ title: "Plan for B" }), saved(), saved({ title: "Plan vs them" }), false);
    expect(merged.evaluation.title).toBe("Plan for B vs them");
  });

  it("keeps the title and status of the side that changed them", () => {
    const merged = mergeEvaluations(saved({ title: "Mine" }), saved(), saved({ status: "Done", blocks: [text("a")] }), false);
    // Locked in elsewhere: this page's title waits.
    expect(merged.held).toBe(true);
    expect(merged.evaluation).toEqual({ title: "Mine", blocks: [text("a")], status: "Done" });
    expect(mergeEvaluations(saved({ title: "Mine" }), saved(), saved({ blocks: [text("a")] }), false))
      .toEqual({ held: false, evaluation: { title: "Mine", blocks: [text("a")], status: "In progress" } });
  });

  it("holds nothing when this page changed nothing, or chose the status itself", () => {
    expect(mergeEvaluations(saved(), saved(), saved({ status: "Done" }), false).held).toBe(false);
    // The coach pressed Edit here: their choice wins over the lock, with their changes.
    const unlocked = mergeEvaluations(saved({ title: "Mine", status: "In progress" }), saved({ status: "Done" }),
      saved({ status: "Done", title: "Theirs" }), true);
    expect(unlocked).toEqual({ held: false, evaluation: saved({ title: "Mine Theirs" }) });
    // The coach locked it in here too.
    expect(mergeEvaluations(saved({ title: "Mine", status: "Done" }), saved(), saved({ status: "Done" }), true).held)
      .toBe(false);
  });

  it("holds a first evaluation locked in elsewhere before this page saved", () => {
    const merged = mergeEvaluations({ title: "", blocks: [text("a")], status: "In progress" }, null,
      { title: "", blocks: [], status: "Done" }, false);
    expect(merged.held).toBe(true);
    expect(merged.evaluation.status).toBe("Done");
  });
});
