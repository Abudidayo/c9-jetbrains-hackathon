import { describe, expect, it } from "vitest";
import { caretAfter, mergeText } from "./mergeText";

describe("mergeText", () => {
  it("keeps the words both typed at the end of the same note, the same on both screens", () => {
    const merged = mergeText("First note", "First note plus A words", "First note plus B words");
    expect(merged).toBe("First note plus A words plus B words");
    expect(mergeText("First note", "First note plus B words", "First note plus A words")).toBe(merged);
  });

  it("keeps changes to different parts, and what both took out stays out", () => {
    expect(mergeText("They push B late", "They always push B late", "They push B very late"))
      .toBe("They always push B very late");
    expect(mergeText("They push B late", "They push late", "They push B")).toBe("They push ");
    expect(mergeText("a b c", "a c", "a b")).toBe("a ");
    expect(mergeText("smoke mid", "smoke top mid", "")).toBe("top ");
  });

  it("keeps both words where both changed the same one", () => {
    expect(mergeText("the cat", "the dog", "the cow")).toBe("the cow dog");
    expect(mergeText("the cat", "the", "the cow")).toBe("the cow");
  });

  it("is the side that changed when only one did, and either when both typed the same", () => {
    expect(mergeText("a", "a b", "a")).toBe("a b");
    expect(mergeText("a", "a", "a c")).toBe("a c");
    expect(mergeText("a", "a b", "a b")).toBe("a b");
    expect(mergeText("", "first", "second")).toBe("first second");
  });

  it("puts in once what one side typed and the other typed more of", () => {
    expect(mergeText("Go", "Go mid", "Go mid now")).toBe("Go mid now");
  });

  it("is quick on a note as long as a text can be", () => {
    const long = "word ".repeat(4000);
    const started = performance.now();
    const merged = mergeText(long, `start ${long}`, `${long}end`);
    expect(merged).toBe(`start ${long}end`);
    expect(mergeText(long, "", `${long.slice(0, 9000)} middle ${long.slice(9000)}`).trim()).toBe("middle");
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("keeps letters outside the basic ones whole", () => {
    expect(mergeText("Jett 🔥", "Jett 🔥 dash", "Jett 🔥 ça")).toBe("Jett 🔥 dash ça");
  });
});

// Random pairs of edits to the same invented note. Each side puts in words only it uses, so each can be found after.
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const vocabulary = ["smoke", "mid", "push", "B", "late", "they", "rotate", "", ".", ",", "\n", "A", "main"];

function edit(text: string, marker: string, next: () => number) {
  const words = text.split(" ");
  let added = 0;
  // Each side's words are numbered, so each can be found after.
  for (let count = Math.floor(next() * 4); count >= 0; count--) {
    const at = Math.floor(next() * (words.length + 1));
    const roll = next();
    if (roll < .5) words.splice(at, 0, `${marker}${++added}`);
    else if (roll < .75) words.splice(at, Math.ceil(next() * 3));
    else words.splice(at, 1, `${marker}${++added}`);
  }
  const joined = words.join(next() < .2 ? "  " : " ");
  // A word put in can be taken out again by a later edit of the same side.
  return { text: joined, added: joined.match(new RegExp(`${marker}\\d+`, "g")) ?? [] };
}

function note(next: () => number) {
  return Array.from({ length: Math.floor(next() * 12) }, () => vocabulary[Math.floor(next() * vocabulary.length)])
    .join(" ");
}

const count = (text: string, word: string) => text.split(new RegExp(`(?<![\\w])${word}(?![\\w])`)).length - 1;

describe("mergeText on random pairs of edits", () => {
  it("gives the same text from either side, with every word either added once, and settles", () => {
    const next = random(7);
    for (let round = 0; round < 3000; round++) {
      const base = note(next);
      const a = edit(base, "ann", next);
      const b = edit(base, "bo", next);
      const merged = mergeText(base, a.text, b.text);
      expect(mergeText(base, b.text, a.text), `${base} | ${a.text} | ${b.text}`).toBe(merged);
      for (const word of [...a.added, ...b.added]) expect(count(merged, word), merged).toBe(1);
      // A saves first, B puts both together and saves that, and A reads it: both have the same text, and putting it
      // together again changes nothing.
      expect(mergeText(a.text, a.text, merged)).toBe(merged);
      expect(mergeText(a.text, merged, merged)).toBe(merged);
      expect(mergeText(merged, merged, merged)).toBe(merged);
      // A typed on meanwhile: A's new words join what B saved.
      const more = edit(a.text, "cy", next);
      const again = mergeText(a.text, more.text, merged);
      expect(mergeText(a.text, merged, more.text)).toBe(again);
      for (const word of more.added) expect(count(again, word), again).toBe(1);
      expect(mergeText(merged, merged, again)).toBe(again);
    }
  });
});

describe("caretAfter", () => {
  it("stays in the same words when the other's words come in before or after it", () => {
    // After it: it stays.
    expect(caretAfter("First note plus A", "First note plus A plus B words", 17)).toBe(17);
    expect(caretAfter("First note plus A", "First note plus A plus B words", 5)).toBe(5);
    // Before it: it moves on with the words after it.
    expect(caretAfter("First note plus Z", "First note plus B words plus Z", 17)).toBe(30);
    expect(caretAfter("note", "Their note", 2)).toBe(8);
    // Where the other took words out before it.
    expect(caretAfter("Their note", "note", 8)).toBe(2);
    expect(caretAfter("same", "same", 3)).toBe(3);
  });
});
