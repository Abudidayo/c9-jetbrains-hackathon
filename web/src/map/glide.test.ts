import { expect, it } from "vitest";
import { iconScale } from "./appearance";
import { glideMarkers, SLIDE_MS, slideMarkers } from "./glide";
import { playerMarkers, PORTRAIT_SIZE } from "./layout";
import { MAP_SIZE } from "./projection";

// Invented projected positions: far enough apart to need no room, and close enough to need some.
function pair(gap: number, x = 300) {
  return playerMarkers([
    { player_id: "wren", position: { x, y: 400 } },
    { player_id: "moth", position: { x: x + gap, y: 400 } },
  ], point => point);
}

const before = pair(60);
const crowded = pair(20);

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
  const jumped = pair(20, 300 + PORTRAIT_SIZE + 45);
  expect(glideMarkers(jumped, state, 16, true).shown).toEqual(jumped);
});

it.each([["icon size", PORTRAIT_SIZE * iconScale.large, 0], ["side of the map", PORTRAIT_SIZE, 180]])(
  "uses the layout positions immediately after a change of the %s", (_, size, rotation) => {
    const { state } = glideMarkers(before, null, 0, true);
    const changed = glideMarkers(crowded, state, 16, true, size, rotation);
    expect(changed.shown).toEqual(crowded);
    // The next moves glide again.
    expect(glideMarkers(pair(10), changed.state, 32, true, size, rotation).shown).not.toEqual(pair(10));
  });

it("starts a player missing from the previous frame at its layout position", () => {
  const first = glideMarkers(before, null, 0, true);
  const withoutMoth = glideMarkers([before[0]], first.state, 16, true);
  expect(glideMarkers(crowded, withoutMoth.state, 32, true).shown[1]).toEqual(crowded[1]);
});

const near = (inset: number) => inset;
const far = (inset: number) => MAP_SIZE - inset;

it.each([["bottom", "y", far], ["top", "y", near], ["right", "x", far], ["left", "x", near]] as const)(
  "leaves a settled portrait of any size in place and keeps it inside the %s edge when it moves", (_, axis, edge) => {
    for (const scale of Object.values(iconScale)) {
      const size = PORTRAIT_SIZE * scale;
      const margin = size / 2 + 8;
      const lone = (inset: number) => playerMarkers([
        { player_id: "wren", position: { x: 400, y: 400, [axis]: edge(inset) } },
      ], point => point, size);
      const start = lone(margin + 2);
      const first = glideMarkers(start, null, 0, true, size);
      const settled = glideMarkers(start, first.state, 16, true, size);
      expect(settled.shown).toEqual(start);

      const { shown: [marker] } = glideMarkers(lone(15), settled.state, 32, true, size);
      expect(marker[axis]).toBeCloseTo(edge(margin));
    }
  });

// Invented: one player whose recorded place moves 200 map units to the right.
const lone = (x: number) => playerMarkers([{ player_id: "wren", position: { x, y: 400 } }], point => point);

it("slides a player to a new recorded place in a fixed time, however far, gently at both ends", () => {
  const { state } = slideMarkers(lone(300), null, 0, true);
  const sliding = slideMarkers(lone(500), state, 0, true).state;
  const at = (time: number) => slideMarkers(lone(500), sliding, time, true).shown[0];
  expect(at(0).x).toBe(300);
  // Slow to start, half way at half time, and on the new place once the time is up.
  expect(at(SLIDE_MS / 10).x).toBeLessThan(310);
  expect(at(SLIDE_MS / 2).x).toBeCloseTo(400);
  expect(at(SLIDE_MS / 2).anchor.x).toBe(at(SLIDE_MS / 2).x);
  expect(at(SLIDE_MS).x).toBe(500);
  expect(at(SLIDE_MS * 4).x).toBe(500);
});

it("starts a new slide from where the player is when another place is recorded during a slide", () => {
  const first = slideMarkers(lone(300), null, 0, true);
  const sliding = slideMarkers(lone(500), first.state, 0, true);
  const midway = slideMarkers(lone(500), sliding.state, 100, true);
  const turned = slideMarkers(lone(200), midway.state, 100, true);
  expect(turned.shown[0].x).toBeCloseTo(midway.shown[0].x, 6);
  expect(slideMarkers(lone(200), turned.state, 100 + SLIDE_MS, true).shown[0].x).toBe(200);
});

it("shows each player at their place at once when paused, and keeps a paused frame still", () => {
  const { state } = slideMarkers(lone(300), null, 0, true);
  const paused = slideMarkers(lone(500), state, 10, false);
  expect(paused.shown).toEqual(lone(500));
  expect(slideMarkers(lone(500), paused.state, 500, false).shown).toEqual(paused.shown);
  // Playing on from a pause doesn't slide from a place shown before it.
  expect(slideMarkers(lone(500), paused.state, 20, true).shown).toEqual(lone(500));
});

it("shows a new icon size or side of the map at once while sliding", () => {
  const { state } = slideMarkers(lone(300), null, 0, true);
  expect(slideMarkers(lone(500), state, 10, true, PORTRAIT_SIZE * iconScale.large).shown).toEqual(lone(500));
  expect(slideMarkers(lone(500), state, 10, true, PORTRAIT_SIZE, 180).shown).toEqual(lone(500));
});

it("shows a death at its recorded place at once, never sliding the death mark there", () => {
  // Invented: Wren last stood at 300 and the kill records the death at 500.
  const at = (x: number, alive: boolean | null) =>
    playerMarkers([{ player_id: "wren", alive, position: { x, y: 400 } }], point => point);
  const { state } = slideMarkers(at(300, true), null, 0, true);
  const died = slideMarkers(at(500, false), state, 0, true);
  expect(died.shown).toEqual(at(500, false));
  expect(slideMarkers(at(500, false), died.state, SLIDE_MS / 2, true).shown).toEqual(at(500, false));
  // A living player still slides.
  const walking = slideMarkers(at(500, true), state, 0, true).state;
  expect(slideMarkers(at(500, true), walking, SLIDE_MS / 2, true).shown[0].x).toBeCloseTo(400);
});
