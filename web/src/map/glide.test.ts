import { expect, it } from "vitest";
import { iconScale } from "./appearance";
import { SLIDE_MS, slideMarkers } from "./glide";
import { playerMarkers, PORTRAIT_SIZE } from "./layout";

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
