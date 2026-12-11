import type { components } from "../../api/schema";
import type { BoardBox } from "../../map";
import { calloutDisplayName } from "../../map/callouts";
import { MAP_SIZE, type MapProjection } from "../../map/projection";
import type { MapInfo } from "../../map/types";
import { isDrawing, isLabel, type Drawing } from "../draw/drawings";

export type SnapshotView = components["schemas"]["SnapshotView"];
export type MapRegion = components["schemas"]["MapRegion"];
export type HeatChoice = components["schemas"]["HeatChoice"];
export type UtilityChoice = components["schemas"]["UtilityChoice"];
export type RoundMoment = components["schemas"]["RoundMoment"];
export type MapSnapshotView = Extract<SnapshotView, { kind: "replay_map" | "utility_map" | "heat_map" }>;

/**
 * What the coach picked: the map, or a part that is taken whole. A part names itself, so its snapshot can be titled
 * the way the screen names it.
 */
export type PartTarget =
  | { part: "map"; box?: BoardBox }
  | { part: "heat_player"; playerId: string; name: string }
  | { part: "duel"; row: string; col: string; name: string }
  | { part: "economy_team"; teamId: string; round: number; name: string };

/** A part the camera can take whole, as the part's own element carries it. */
export type WholePart = Exclude<PartTarget, { part: "map" }>;

/** A snapshot ready for its note: where it came from and its title. */
export interface Taken {
  view: SnapshotView;
  title: string;
}

/** A drag shorter than this both ways, in board units, is a click, and a click takes the whole map. */
export const SMALLEST_BOX = 24;
/** The shortest side a box can have, in board units: an eighth of the map, so its picture can be read. */
export const SMALLEST_SIDE = MAP_SIZE / 8;

/** The span of a drag one way: as dragged, or SMALLEST_SIDE around its middle, kept on the board. */
function span(a: number, b: number) {
  const size = Math.abs(a - b);
  if (size >= SMALLEST_SIDE) return { start: Math.min(a, b), size };
  const start = Math.max(0, Math.min((a + b) / 2 - SMALLEST_SIDE / 2, MAP_SIZE - SMALLEST_SIDE));
  return { start, size: SMALLEST_SIDE };
}

/**
 * The box a drag on the board takes, or null when the drag was a click. A box always has a width and a height of at
 * least SMALLEST_SIDE: a straight or short drag is made that size around its middle, so the service never sees a box
 * with no area and the picture is never a sliver.
 */
export function dragBox(from: { x: number; y: number }, to: { x: number; y: number }): BoardBox | null {
  if (Math.abs(from.x - to.x) < SMALLEST_BOX && Math.abs(from.y - to.y) < SMALLEST_BOX) return null;
  const across = span(from.x, to.x);
  const down = span(from.y, to.y);
  return { x: across.start, y: down.start, width: across.size, height: down.size };
}

export function isMapView(view: SnapshotView): view is MapSnapshotView {
  return view.kind === "replay_map" || view.kind === "utility_map" || view.kind === "heat_map";
}

/** The board units the map's own corners are drawn at, as a box of game coordinates. */
export function regionOf(box: BoardBox, projection: MapProjection): MapRegion {
  const a = projection.unproject({ x: box.x, y: box.y });
  const b = projection.unproject({ x: box.x + box.width, y: box.y + box.height });
  return { x_min: Math.min(a.x, b.x), y_min: Math.min(a.y, b.y), x_max: Math.max(a.x, b.x), y_max: Math.max(a.y, b.y) };
}

/** Where a saved region is on the board, kept on the board. The map is only ever turned in quarter turns. */
export function boxOf(region: MapRegion, projection: MapProjection): BoardBox {
  const a = projection.project({ x: region.x_min, y: region.y_min });
  const b = projection.project({ x: region.x_max, y: region.y_max });
  const left = Math.max(0, Math.min(a.x, b.x));
  const top = Math.max(0, Math.min(a.y, b.y));
  const right = Math.min(MAP_SIZE, Math.max(a.x, b.x));
  const bottom = Math.min(MAP_SIZE, Math.max(a.y, b.y));
  return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

/** The drawings saved with a snapshot, as far as they can still be read. */
export function readSnapshotDrawings(view: MapSnapshotView): Drawing[] {
  return view.drawings.filter(isDrawing);
}

// A marker's or a label's plate reaches past its point, so one just outside the box still shows in it.
const LABEL_REACH = 120;

/** The drawings that show in the box, or all of them for the whole map. */
export function drawingsIn(drawings: Drawing[], box: BoardBox | undefined, projection: MapProjection): Drawing[] {
  if (!box) return drawings;
  return drawings.filter((drawing) => {
    const points = drawing.points.map(projection.project);
    const reach = isLabel(drawing) ? LABEL_REACH : drawing.kind === "Circle" && points[1]
      ? Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) : 0;
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    return Math.min(...xs) - reach <= box.x + box.width && Math.max(...xs) + reach >= box.x
      && Math.min(...ys) - reach <= box.y + box.height && Math.max(...ys) + reach >= box.y;
  });
}

/** The named place nearest the middle of the box, among those inside it, or null when none is. */
export function placeName(map: MapInfo, box: BoardBox, projection: MapProjection): string | null {
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  let best: { name: string; distance: number } | null = null;
  for (const callout of map.callouts) {
    const point = projection.project(callout);
    if (point.x < box.x || point.x > box.x + box.width || point.y < box.y || point.y > box.y + box.height) continue;
    const distance = Math.hypot(point.x - centre.x, point.y - centre.y);
    if (!best || distance < best.distance) best = { name: calloutDisplayName(callout), distance };
  }
  return best?.name ?? null;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface NotePlace {
  left: number;
  top: number;
  width: number;
  /** The most the note may take, so it scrolls inside instead of reaching over what was picked. */
  maxHeight: number;
  /** True when no side had the usual room, so the note is smaller than usual and leaves its picture out. */
  cramped: boolean;
}

export const NOTE_WIDTH = 520;
const NARROWEST = 360;
const LOWEST = 260;
const GAP = 16;
const MARGIN = 12;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));

type Way = "left" | "right" | "below" | "above";

/**
 * Where the note goes: beside what was picked and never over it. A part of the side panel prefers its left and a box
 * on the map its right, as on the prototype, then the other side, then below and above. A side is used when the note
 * fits there at 360 pixels wide or more; it is narrowed to the room there, and it scrolls inside when it is taller than
 * the room. When no side has that much room, the note takes the biggest room there is, at that room's size, still
 * never over the pick.
 */
export function placeNote(pick: Rect, height: number, bounds: Rect, prefer: "left" | "right"): NotePlace {
  const fullHeight = bounds.bottom - bounds.top - 2 * MARGIN;
  const fullWidth = bounds.right - bounds.left - 2 * MARGIN;
  const room: Record<Way, number> = {
    right: bounds.right - MARGIN - (pick.right + GAP),
    left: pick.left - GAP - (bounds.left + MARGIN),
    below: bounds.bottom - MARGIN - (pick.bottom + GAP),
    above: pick.top - GAP - (bounds.top + MARGIN),
  };
  const sides = prefer === "left" ? (["left", "right"] as const) : (["right", "left"] as const);
  const across = (way: "left" | "right", width: number, cramped: boolean): NotePlace => {
    const left = way === "right" ? pick.right + GAP : pick.left - GAP - width;
    const top = clamp(pick.top, bounds.top + MARGIN, bounds.bottom - MARGIN - Math.min(height, fullHeight));
    return { left, top, width, maxHeight: Math.max(0, fullHeight), cramped };
  };
  const along = (way: "below" | "above", cramped: boolean): NotePlace => {
    const width = Math.min(NOTE_WIDTH, fullWidth);
    const left = clamp((pick.left + pick.right) / 2 - width / 2, bounds.left + MARGIN, bounds.right - MARGIN - width);
    const shown = Math.min(height, room[way]);
    const top = way === "below" ? pick.bottom + GAP : pick.top - GAP - shown;
    return { left, top, width, maxHeight: room[way], cramped };
  };
  for (const way of sides) {
    if (room[way] >= NARROWEST) return across(way, Math.min(NOTE_WIDTH, room[way]), false);
  }
  for (const way of ["below", "above"] as const) {
    if (room[way] >= LOWEST) return along(way, false);
  }
  // No side has the usual room: the one with the most, the preferred side first on a tie. The note is as wide or as
  // tall as that room, so it never reaches over the pick.
  const area = (way: Way) => Math.max(0, room[way]) * (way === "left" || way === "right" ? fullHeight : fullWidth);
  const best = ([...sides, "below", "above"] as const).reduce((most, way) => area(way) > area(most) ? way : most);
  if (best === "below" || best === "above") return along(best, true);
  return across(best, Math.max(0, room[best]), true);
}

export function overlaps(a: Rect, b: Rect) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}
