import { expect, it } from "vitest";
import { keepOthers } from "./drawings";
import type { Drawing } from "./drawings";

const line = (x: number): Drawing => ({ kind: "Line", colour: "White", size: "Medium", points: [{ x, y: 0 }, { x, y: 9 }] });

it("returns this tab's drawings as they are when nothing changed elsewhere", () => {
  const synced = [line(1), line(2)];
  const mine = [line(2), line(3)];
  expect(keepOthers(synced, mine, [line(1), line(2)])).toBe(mine);
});

it("keeps what another tab added or removed along with this tab's own changes", () => {
  // Here line 1 was erased and line 3 drawn; elsewhere line 2 was erased and line 4 drawn.
  const merged = keepOthers([line(1), line(2)], [line(2), line(3)], [line(1), line(4)]);
  expect(merged).toEqual([line(3), line(4)]);
});

it("counts identical drawings one by one", () => {
  expect(keepOthers([line(1), line(1)], [line(1), line(1)], [line(1)])).toEqual([line(1)]);
  expect(keepOthers([line(1)], [line(1)], [line(1), line(1)])).toEqual([line(1), line(1)]);
});
