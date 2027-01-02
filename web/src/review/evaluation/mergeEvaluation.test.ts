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

  it("keeps what the other side wrote in a block this page removed and put back", () => {
    const removed = [text("a"), text("c")];
    const putBack = mergeBlocks(removed, base, [text("a"), text("b", "b theirs"), text("c")], new Map([["b", text("b")]]));
    expect(ids(putBack)).toEqual(["a:a", "b:b theirs", "c:c"]);
    // Also with words of this page's own typed in it since.
    const typed = [text("a"), text("b", "mine b"), text("c")];
    expect(ids(mergeBlocks(removed, typed, [text("a"), text("b", "b theirs"), text("c")], new Map([["b", text("b")]]))))
      .toEqual(["a:a", "b:mine b theirs", "c:c"]);
    // Removed on the other side too, it stays put back.
    expect(ids(mergeBlocks(removed, base, removed, new Map([["b", text("b")]])))).toEqual(["a:a", "b:b", "c:c"]);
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

describe("mergeEvaluations after saves whose answer was lost", () => {
  const page = (title: string, blocks: EvaluationBlock[], status: Evaluation["status"] = "In progress"): Evaluation =>
    ({ title, blocks, status });
  const before = page("Plan", base);
  const words = ({ title, blocks }: Evaluation) => [title, ...ids(blocks)];

  it("replaces this page's own earlier words, also when someone else changed something since", () => {
    const sent = [page("Plan", [text("a", "Rush A"), text("b"), text("c")])];
    const mine = page("Plan", [text("a", "Hold B"), text("b"), text("c")]);
    const theirs = page("Their title", [text("a", "Rush A"), text("b", "theirs"), text("c")]);
    expect(words(mergeEvaluations(mine, before, theirs, false, sent).evaluation))
      .toEqual(["Their title", "a:Hold B", "b:theirs", "c:c"]);
  });

  it("finds the one that went in among several", () => {
    const sent = ["Rush A", "Rush A fast", "Hold B"].map(said => page(said, base));
    for (const { title } of sent) {
      const theirs = page(title, [...base, text("d", "theirs")]);
      expect(words(mergeEvaluations(page("Hold B now", base), before, theirs, false, sent).evaluation))
        .toEqual(["Hold B now", "a:a", "b:b", "c:c", "d:theirs"]);
    }
  });

  it("keeps out a note added in one of them and removed since, and keeps one put back since", () => {
    const sent = [page("Plan", [text("b"), text("c"), text("new")])];
    const theirs = page("Their title", [text("b"), text("c"), text("new")]);
    expect(words(mergeEvaluations(before, before, theirs, false, sent).evaluation)).toEqual(["Their title", "a:a", "b:b", "c:c"]);
  });

  it("keeps an order put back since", () => {
    const sent = [page("Plan", [text("c"), text("a"), text("b")])];
    const theirs = page("Their title", sent[0].blocks);
    expect(words(mergeEvaluations(before, before, theirs, false, sent).evaluation)).toEqual(["Their title", "a:a", "b:b", "c:c"]);
  });

  it("unlocks what this page itself locked in", () => {
    const sent = [page("Plan", base, "Done")];
    const merged = mergeEvaluations(before, before, page("Their title", base, "Done"), true, sent);
    expect(merged).toEqual({ held: false, evaluation: page("Their title", base) });
  });

  it("keeps what someone else wrote when none of them went in", () => {
    const sent = [page("Rush A", base)];
    const theirs = page("Watch mid", base);
    expect(words(mergeEvaluations(page("Hold B", base), before, theirs, false, sent).evaluation)[0]).toBe(
      mergeEvaluations(page("Hold B", base), before, theirs, false).evaluation.title);
  });
});
