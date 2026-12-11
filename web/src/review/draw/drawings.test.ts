import { expect, it } from "vitest";
import { mergeDrawings, readDrawings, withUnansweredSaves } from "./drawings";
import type { Drawing } from "./drawings";

// Invented map drawings.
const line = (id: string, x: number): Drawing => ({
  id, kind: "Line", colour: "White", size: "Medium", points: [{ x, y: 0 }, { x, y: 9 }],
});
const star = (x: number): Drawing => ({
  id: "star", kind: "Star", colour: "White", size: "Medium", points: [{ x, y: 0 }], label: "Star",
});

it("returns this tab's drawings as they are when nothing changed elsewhere", () => {
  const base = [line("first", 1), line("second", 2)];
  const mine = [base[1], line("third", 3)];
  expect(mergeDrawings(base, mine, structuredClone(base))).toBe(mine);
});

it("keeps what another tab added or removed along with this tab's own changes", () => {
  // Here the first line was erased and a new one drawn. Elsewhere the second line was erased and two drawn.
  const base = [line("first", 1), line("second", 2)];
  const local = line("local", 3);
  const others = [line("other-1", 4), line("other-2", 4)];
  expect(mergeDrawings(base, [base[1], local], [base[0], ...others])).toEqual([local, ...others]);
});

it("keeps one marker at this tab's position when both tabs moved it", () => {
  expect(mergeDrawings([star(1)], [star(2)], [star(3)])).toEqual([star(2)]);
});

it("keeps a drawing erased in another tab erased, even where this tab moved it", () => {
  expect(mergeDrawings([star(1)], [star(2)], [])).toEqual([]);
});

it("shows the other tab's move when this tab left the drawing alone", () => {
  expect(mergeDrawings([star(1)], [star(1)], [star(3)])).toEqual([star(3)]);
});

it("counts what an unanswered save wrote as this tab's own", () => {
  // This tab drew a line and erased the star. The answer was lost, but the service saved both changes.
  const drawn = line("drawn", 5);
  expect(withUnansweredSaves([star(1)], [{ theirs: [star(1)], content: [drawn] }], [drawn])).toEqual([drawn]);
});

it("counts a drawing an unanswered save added as this tab's own, even after another tab moved it", () => {
  const settled = withUnansweredSaves([], [{ theirs: [], content: [star(1)] }], [star(2)]);
  expect(settled).toEqual([star(1)]);
  // Undo of the add then removes it, as it would after a save that answered.
  expect(mergeDrawings(settled, [], [star(2)])).toEqual([]);
});

it("counts all of an unanswered save's changes as written once a drawing it added is saved", () => {
  // This tab drew a line and erased the star. The service saved both, then another tab brought the star back.
  const drawn = line("drawn", 5);
  const settled = withUnansweredSaves([star(1)], [{ theirs: [star(1)], content: [drawn] }], [star(1), drawn]);
  expect(settled).toEqual([drawn]);
  // So the next save keeps the star the other tab brought back.
  expect(mergeDrawings(settled, [drawn], [star(1), drawn])).toEqual([drawn, star(1)]);
});

it("keeps the drawings this tab last read when an unanswered save was not written", () => {
  const base = [star(1)];
  expect(withUnansweredSaves(base, [{ theirs: [star(1)], content: [line("drawn", 5)] }], [star(1)])).toBe(base);
});

it("does not count another tab's erase, which an unanswered save only passed on, as this tab's own", () => {
  // Another tab erased the star before this tab's save, which left it out for that reason.
  const base = [star(1)];
  expect(withUnansweredSaves(base, [{ theirs: [], content: [] }], [])).toBe(base);
});

it("assigns the same IDs to the same version 1 drawings on each read", () => {
  const { kind, colour, size, points } = line("first", 1);
  const oldLine = { kind, colour, size, points };
  const document = { schema_version: 1, content: [oldLine, oldLine] };
  const expected = [{ ...oldLine, id: "v1-0" }, { ...oldLine, id: "v1-1" }];
  expect(readDrawings(document)).toEqual(expected);
  expect(readDrawings(structuredClone(document))).toEqual(expected);
});

it("accepts version 2 drawings with distinct IDs and rejects repeated or empty IDs", () => {
  const first = line("first", 1);
  const second = line("second", 2);
  expect(readDrawings({ schema_version: 2, content: [first, second] })).toEqual([first, second]);
  for (const id of [first.id, ""]) {
    expect(() => readDrawings({ schema_version: 2, content: [first, { ...second, id }] }))
      .toThrow("The saved drawings for this game could not be read.");
  }
});
