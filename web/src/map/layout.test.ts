import { expect, it } from "vitest";
import { placePlayerNames } from "./layout";

const player = { id: "player", name: "P", x: 100, y: 100 };
const blockers = [
  { id: "below", x: 100, y: 122 },
  { id: "above", x: 100, y: 78 },
  { id: "right", x: 120, y: 100 },
  { id: "left", x: 80, y: 100 },
];

it("tries below, above, right and left, then the next row below a crowd", () => {
  for (const [count, [x, y]] of [[100, 122], [100, 78], [119.9, 100], [80.1, 100], [100, 140]].entries()) {
    const [label] = placePlayerNames([player, ...blockers.slice(0, count)], 20, 10);
    expect(label.x).toBeCloseTo(x);
    expect(label.y).toBeCloseTo(y);
  }
});

it("keeps a previous spot when it still fits and moves it when a face blocks it", () => {
  const [first] = placePlayerNames([player, blockers[0]], 20, 10);
  const previous = new Map([[first.id, first.slot]]);
  const moved = { ...player, x: 101, y: 101 };
  const [second] = placePlayerNames([moved], 20, 10, previous);
  expect(second).toMatchObject({ x: 101, y: 79 });
  const [third] = placePlayerNames([moved, blockers[1]], 20, 10, previous);
  expect(third).toMatchObject({ x: 101, y: 123 });
});

it("keeps names inside the crop and leaves out a name with no free spot", () => {
  const crop = { x: 100, y: 50, width: 100, height: 70 };
  const [label] = placePlayerNames([player], 20, 10, undefined, crop);
  expect(label.x).toBeGreaterThan(crop.x);
  expect(label.y).toBeLessThan(player.y);
  expect(placePlayerNames([player], 20, 10, undefined, { x: 89, y: 89, width: 22, height: 22 })).toEqual([]);
});
