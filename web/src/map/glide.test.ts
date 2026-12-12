import { expect, it } from "vitest";
import { glideMarkers } from "./glide";
import { playerMarkers, PORTRAIT_SIZE } from "./layout";
import { MAP_SIZE } from "./projection";

// Invented projected positions, on either side of the overlap threshold.
function pair(gap: number, x = 300) {
  return playerMarkers([
    { player_id: "wren", position: { x, y: 400 } },
    { player_id: "moth", position: { x: x + gap, y: 400 } },
  ], point => point);
}

const before = pair(49);
const crowded = pair(47);

it("eases only a small fraction of the overlap offset in 16 ms", () => {
  const { state } = glideMarkers(before, null, 0, true);
  const { shown } = glideMarkers(crowded, state, 16, true);
  for (const [index, marker] of shown.entries()) {
    const targetOffset = crowded[index].x - marker.anchor.x;
    const offset = marker.x - marker.anchor.x;
    expect(Math.abs(offset)).toBeGreaterThan(0);
    expect(Math.abs(offset)).toBeLessThan(Math.abs(targetOffset) / 4);
    expect(offset).toBeCloseTo(targetOffset * (1 - Math.exp(-16 / 90)));
  }
});

it("settles at the layout positions after about 600 ms", () => {
  let frame = glideMarkers(before, null, 0, true);
  for (let time = 16; time <= 608; time += 16) {
    frame = glideMarkers(crowded, frame.state, time, true);
  }
  for (const [index, marker] of frame.shown.entries()) {
    const target = crowded[index];
    expect(Math.hypot(marker.x - target.x, marker.y - target.y)).toBeLessThan(0.5);
  }
});

it("uses the layout positions immediately when gliding is off", () => {
  const { state } = glideMarkers(before, null, 0, true);
  expect(glideMarkers(crowded, state, 16, false).shown).toEqual(crowded);
});

it("snaps to the layout positions when anchors jump a portrait size or more", () => {
  const { state } = glideMarkers(before, null, 0, true);
  const jumped = pair(47, 300 + PORTRAIT_SIZE + 3);
  expect(glideMarkers(jumped, state, 16, true).shown).toEqual(jumped);
});

it("starts a player missing from the previous frame at its layout position", () => {
  const first = glideMarkers(before, null, 0, true);
  const withoutMoth = glideMarkers([before[0]], first.state, 16, true);
  expect(glideMarkers(crowded, withoutMoth.state, 32, true).shown[1]).toEqual(crowded[1]);
});

it.each([
  ["bottom", "y", 985, 1009],
  ["top", "y", MAP_SIZE - 985, MAP_SIZE - 1009],
  ["right", "x", 985, 1009],
  ["left", "x", MAP_SIZE - 985, MAP_SIZE - 1009],
] as const)("leaves a settled portrait in place and keeps it inside the %s edge when it moves", (_, axis, from, to) => {
  const lone = (coordinate: number) => playerMarkers([
    { player_id: "wren", position: { x: 400, y: 400, [axis]: coordinate } },
  ], point => point);
  const start = lone(from);
  const first = glideMarkers(start, null, 0, true);
  const settled = glideMarkers(start, first.state, 16, true);
  expect(settled.shown).toEqual(start);

  const { shown: [marker] } = glideMarkers(lone(to), settled.state, 32, true);
  const margin = PORTRAIT_SIZE / 2 + 8;
  expect(marker[axis]).toBeGreaterThanOrEqual(margin);
  expect(marker[axis]).toBeLessThanOrEqual(MAP_SIZE - margin);
});
