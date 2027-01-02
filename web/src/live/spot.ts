import type { MapProjection } from "../map/projection";
import { boardPoint, keepInRange, pixelsPerUnit, WHOLE_MAP, isZoomed, type ScreenSize, type ZoomView } from "../map/zoom";
import type { LiveSpot, LiveZoom } from "./messages";

/** Where a drawing belongs and who sees a cursor: `Replay:7` for round 7 on the Replay, else the tab (D-068). */
export type Place = string;

export function placeOf(tab: LiveSpot["tab"], roundNumber: number | null | undefined): Place {
  return tab === "Replay" && roundNumber ? `Replay:${roundNumber}` : tab;
}

export const spotPlace = (spot: LiveSpot) => placeOf(spot.tab, spot.round_number);

/** Where someone is, in the app's words: "Round 3", or the tab. */
export function spotWords(spot: LiveSpot | null) {
  if (!spot) return "Opening the game";
  return spot.tab === "Replay" && spot.round_number ? `Round ${spot.round_number}` : spot.tab;
}

/**
 * Someone's moment in their round now: it runs on from what they last sent while they play. `duration` stops it at the
 * round's end, where the player stops too.
 */
export function momentNow(spot: LiveSpot, sentAt: number, now: number, duration?: number | null) {
  const run = spot.playing ? Math.max(0, now - sentAt) / 1000 * spot.speed : 0;
  const seconds = spot.seconds + run;
  return typeof duration === "number" ? Math.min(seconds, duration) : seconds;
}

/**
 * Everything in a spot but its clock, so two spots can be told apart without the clock running on. A change here is
 * a move: another tab, round, play or pause, speed, filter, zoom or the evaluation.
 */
export function spotKey(spot: LiveSpot) {
  const { seconds: _seconds, zoom, ...rest } = spot;
  void _seconds;
  return JSON.stringify([rest, zoom && [round(zoom.x), round(zoom.y), round(zoom.scale * 100)]]);
}

const round = (value: number) => Math.round(value);

/** The part of the map on screen in game coordinates, or null for the whole map. */
export function liveZoomOf(view: ZoomView, projection: MapProjection | null): LiveZoom | null {
  if (!projection || !isZoomed(view)) return null;
  const centre = projection.unproject({ x: view.x, y: view.y });
  return { x: centre.x, y: centre.y, scale: Math.min(20, Math.max(1, view.zoom)) };
}

/** Someone's zoom on this page's map, which can be turned another way than theirs. */
export function zoomViewOf(zoom: LiveZoom | null | undefined, projection: MapProjection | null, size: ScreenSize | null): ZoomView {
  if (!zoom || !projection) return WHOLE_MAP;
  const centre = projection.project({ x: zoom.x, y: zoom.y });
  const view = { zoom: zoom.scale, x: centre.x, y: centre.y };
  return size ? keepInRange(view, size) : view;
}

/** Two zooms that show the same part of the map, give or take what rounding and a turn of the map leave. */
export function sameZoom(a: LiveZoom | null, b: LiveZoom | null, projection: MapProjection | null) {
  if (!a || !b || !projection) return a === b || (!a === !b && !projection);
  const from = projection.project(a);
  const to = projection.project(b);
  return Math.abs(a.scale - b.scale) < .01 && Math.hypot(from.x - to.x, from.y - to.y) < 1;
}

type Box = { left: number; top: number; width: number; height: number };

/** The point in game coordinates under a point on screen, over the live map's board. */
export function gamePointAt(client: { x: number; y: number }, board: Box, view: ZoomView, projection: MapProjection) {
  const size = { width: board.width, height: board.height };
  if (!size.width || !size.height) return null;
  const point = boardPoint(keepInRange(view, size), size, { x: client.x - board.left, y: client.y - board.top });
  return projection.unproject(point);
}

/** Where a point in game coordinates is on screen, over this page's board with its own zoom and turn. */
export function screenPointOf(game: { x: number; y: number }, board: Box, view: ZoomView, projection: MapProjection) {
  const size = { width: board.width, height: board.height };
  if (!size.width || !size.height) return null;
  const shown = keepInRange(view, size);
  const scale = pixelsPerUnit(shown, size);
  const point = projection.project(game);
  return {
    x: board.left + size.width / 2 + (point.x - shown.x) * scale,
    y: board.top + size.height / 2 + (point.y - shown.y) * scale,
  };
}

/** The speeds the player has, nearest to someone else's. */
export function playerSpeed(speed: number): 0.5 | 1 | 2 | 4 {
  const speeds = [0.5, 1, 2, 4] as const;
  return speeds.reduce((best, option) => Math.abs(option - speed) < Math.abs(best - speed) ? option : best, 1);
}
