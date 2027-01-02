import { expect, it } from "vitest";
import { getMapByName } from "../map";
import { mapProjection } from "../map/projection";
import { WHOLE_MAP } from "../map/zoom";
import type { LiveSpot } from "./messages";
import {
  gamePointAt, liveZoomOf, momentNow, placeOf, playerSpeed, sameZoom, screenPointOf, spotKey, spotWords, zoomViewOf,
} from "./spot";

const map = getMapByName("Ascent")!;
const attack = mapProjection(map, "attacker");
const defence = mapProjection(map, "defender");
const spot: LiveSpot = { tab: "Replay", round_number: 4, seconds: 20, playing: true, speed: 2, evaluation: "closed" };

it("names a place by the round on the Replay and by the tab elsewhere", () => {
  expect(placeOf("Replay", 7)).toBe("Replay:7");
  expect(placeOf("Utility", 7)).toBe("Utility");
  expect(spotWords(spot)).toBe("Round 4");
  expect(spotWords({ ...spot, tab: "Heatmap" })).toBe("Heatmap");
});

it("runs someone's moment on from what they sent while they play, and stops at the round's end", () => {
  expect(momentNow(spot, 1_000, 4_000)).toBe(26);
  expect(momentNow(spot, 1_000, 60_000, 90)).toBe(90);
  expect(momentNow({ ...spot, playing: false }, 1_000, 4_000)).toBe(20);
});

it("tells two spots apart by everything but the running clock", () => {
  expect(spotKey(spot)).toBe(spotKey({ ...spot, seconds: 80 }));
  expect(spotKey(spot)).not.toBe(spotKey({ ...spot, playing: false }));
  expect(spotKey(spot)).not.toBe(spotKey({ ...spot, zoom: { x: 1, y: 2, scale: 2 } }));
});

it("sends the zoom in game coordinates, so it shows the same spot on a map turned the other way", () => {
  const mine = { zoom: 3, x: 300, y: 700 };
  const sent = liveZoomOf(mine, attack)!;
  const theirs = zoomViewOf(sent, defence, null);
  // The defenders' view is the attackers' turned half round.
  expect(theirs.zoom).toBe(3);
  expect(theirs.x).toBeCloseTo(1024 - 300);
  expect(theirs.y).toBeCloseTo(1024 - 700);
  expect(sameZoom(sent, liveZoomOf(theirs, defence), defence)).toBe(true);
  expect(liveZoomOf(WHOLE_MAP, attack)).toBeNull();
  expect(zoomViewOf(null, attack, null)).toEqual(WHOLE_MAP);
});

it("puts a cursor on the same spot of the map whatever each person's zoom and turn", () => {
  const board = { left: 100, top: 50, width: 800, height: 600 };
  const game = gamePointAt({ x: 420, y: 300 }, board, { zoom: 2, x: 400, y: 500 }, attack)!;
  // Another page: its map turned the other way, zoomed elsewhere, in a smaller box.
  const other = { left: 0, top: 0, width: 500, height: 500 };
  const view = { zoom: 1.5, x: 600, y: 480 };
  const there = screenPointOf(game, other, view, defence)!;
  const back = gamePointAt(there, other, view, defence)!;
  expect(back.x).toBeCloseTo(game.x);
  expect(back.y).toBeCloseTo(game.y);
  const mine = screenPointOf(game, board, { zoom: 2, x: 400, y: 500 }, attack)!;
  expect(mine.x).toBeCloseTo(420);
  expect(mine.y).toBeCloseTo(300);
});

it("plays at the player's nearest speed", () => {
  expect(playerSpeed(1)).toBe(1);
  expect(playerSpeed(3.5)).toBe(4);
  expect(playerSpeed(0.6)).toBe(0.5);
});
