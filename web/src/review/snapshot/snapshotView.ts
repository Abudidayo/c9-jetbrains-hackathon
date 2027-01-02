import type { components } from "../../api/schema";
import type { BoardBox } from "../../map";
import type { Floor } from "../../map/floor";
import { calloutDisplayName } from "../../map/callouts";
import { MAP_SIZE, type MapProjection } from "../../map/projection";
import type { MapInfo } from "../../map/types";
import { distance, labelPlate, markerCentre, markerRadius, outline, visionAngle, visionPolygon } from "../draw/drawingGeometry";
import { isDrawing, isLabel, sizes, type Drawing } from "../draw/drawings";

export type SnapshotView = components["schemas"]["SnapshotView"];
export type MapRegion = components["schemas"]["MapRegion"];
export type HeatChoice = components["schemas"]["HeatChoice"];
export type UtilityChoice = components["schemas"]["UtilityChoice"];
export type RoundMoment = components["schemas"]["RoundMoment"];
export type StatsPair = components["schemas"]["StatsPair"];
export type MapSnapshotView = Extract<SnapshotView, { kind: "replay_map" | "utility_map" | "heat_map" | "stats_map" }>;

/** The visible part of the layout window, which can shrink or move when a phone opens its keyboard. */
export function visibleViewport(): Rect {
  const viewport = window.visualViewport;
  if (!viewport) return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const { offsetLeft: left, offsetTop: top, width, height } = viewport;
  return { left, top, right: left + width, bottom: top + height };
}

/**
 * What the coach picked: the map, or a part that is taken whole. A part names itself, so its snapshot can be titled
 * the way the screen names it.
 */
export type PartTarget =
  | { part: "map"; box?: BoardBox }
  | { part: "heat_player"; playerId: string; name: string }
  | { part: "duel"; row: string; col: string; name: string }
  | { part: "economy_team"; teamId: string; round: number; name: string }
  // The panels beside the map, each taken whole. `name` is what the panel shows: the teams, a team or a player.
  | { part: "utility_choice" }
  | { part: "utility_places" }
  | { part: "duels_table"; name: string }
  | { part: "economy_chart"; name: string }
  | { part: "economy_player"; teamId: string; playerId: string; round: number; name: string }
  | { part: "heat_players"; name: string }
  | { part: "heat_notes"; name: string }
  | { part: "round_team"; teamId: string; name: string };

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
  return view.kind === "replay_map" || view.kind === "utility_map" || view.kind === "heat_map" || view.kind === "stats_map";
}

/** The board units the map's own corners are drawn at, as a box of game coordinates. */
export function regionOf(box: BoardBox, projection: MapProjection): MapRegion {
  const a = projection.unproject({ x: box.x, y: box.y });
  const b = projection.unproject({ x: box.x + box.width, y: box.y + box.height });
  return { x_min: Math.min(a.x, b.x), y_min: Math.min(a.y, b.y), x_max: Math.max(a.x, b.x), y_max: Math.max(a.y, b.y) };
}

/**
 * Where a saved region is on the board, kept on the board. The map is only ever turned by quarter turns, so the
 * region's corners still make a box with straight sides, whichever way the map is turned.
 */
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

type Point = { x: number; y: number };

const grow = (box: BoardBox, by: number): BoardBox =>
  ({ x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by });

const holds = (box: BoardBox, { x, y }: Point) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

const meets = (a: BoardBox, b: BoardBox) =>
  a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

/** Whether the straight line from `a` to `b` passes through the box, clipped against it one side at a time. */
function crosses(box: BoardBox, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let low = 0;
  let high = 1;
  const sides: [number, number][] = [
    [-dx, a.x - box.x], [dx, box.x + box.width - a.x], [-dy, a.y - box.y], [dy, box.y + box.height - a.y],
  ];
  for (const [toward, room] of sides) {
    if (toward === 0) {
      if (room < 0) return false;
      continue;
    }
    const at = room / toward;
    if (toward < 0) low = Math.max(low, at);
    else high = Math.min(high, at);
    if (low > high) return false;
  }
  return true;
}

/** Whether the ring of a circle, drawn `width` wide, shows in the box. */
function ringMeets(box: BoardBox, centre: Point, radius: number, width: number) {
  const nearest = {
    x: Math.max(box.x, Math.min(centre.x, box.x + box.width)),
    y: Math.max(box.y, Math.min(centre.y, box.y + box.height)),
  };
  const farthest = Math.max(...[[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height],
    [box.x + box.width, box.y + box.height]].map(([x, y]) => distance(centre, { x, y })));
  return distance(centre, nearest) <= radius + width / 2 && farthest >= radius - width / 2;
}

/** An edge crossing the crop, or the crop wholly inside the filled polygon. In the latter case a ray
 * from the crop's top left to the right crosses the polygon an odd number of times. */
function polygonMeets(box: BoardBox, points: Point[]) {
  let inside = false;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (crosses(box, a, b)) return true;
    if ((a.y > box.y) !== (b.y > box.y) && a.x + (box.y - a.y) * (b.x - a.x) / (b.y - a.y) > box.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** Whether any of the drawing, including its visible sight lines, shows in the box. */
function shows(drawing: Drawing, box: BoardBox, projection: MapProjection, unit: number, floor: Floor | null,
  drawn: Map<string, BoardBox> | undefined) {
  const points = drawing.points.map(projection.project);
  const [from, to] = points;
  if (isLabel(drawing)) {
    const plate = drawn?.get(drawing.id) ?? labelPlate(drawing, from, unit);
    if (meets(plate, box)) return true;
    // A marker's icon too. A text is only its plate.
    if (drawing.kind === "Text") return false;
    const centre = markerCentre(from, unit);
    if (holds(grow(box, markerRadius * unit), centre)) return true;
    return drawing.kind === "Vision" && polygonMeets(box,
      visionPolygon(from, visionAngle(points), drawing.size, floor, projection.rotation));
  }
  const width = sizes[drawing.size];
  if (drawing.kind === "Circle" && to) return ringMeets(box, from, distance(from, to), width);
  const path = outline(drawing, points);
  const inked = grow(box, width / 2);
  if (path.length === 1) return holds(inked, from);
  return path.slice(1).some((end, index) => crosses(inked, path[index], end));
}

/**
 * The drawings that show in the box, or all of them for the whole map. `unit` is the board units to one pixel of the
 * map on screen, which sets the size of a label's plate and a marker's icon. `drawn` has the labels' plates as the
 * browser drew them, by drawing; a plate that is not there is guessed, generously.
 */
export function drawingsIn(drawings: Drawing[], box: BoardBox | undefined, projection: MapProjection, unit: number,
  floor: Floor | null = null, drawn?: Map<string, BoardBox>): Drawing[] {
  if (!box) return drawings;
  return drawings.filter((drawing) => shows(drawing, box, projection, unit, floor, drawn));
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
/** The least room a note without its picture can be read, typed in and saved from: beside the pick, and over or under it. */
const CRAMPED_WIDTH = 240;
const CRAMPED_HEIGHT = 190;
const GAP = 16;
const MARGIN = 12;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));

type Way = "left" | "right" | "below" | "above";

/**
 * Where the note goes: beside what was picked and never over it. A part of the side panel prefers its left and a box
 * on the map its right, as on the prototype, then the other side, then below and above. A side is used when the note
 * fits there at 360 pixels wide or more; it is narrowed to the room there, and it scrolls inside when it is taller than
 * the room. When no side has that much room, the note takes the biggest room there is, at that room's size. Only when
 * no room is big enough to type in, as with the whole map picked on a phone, does it lie over the pick, with its picture.
 */
export function placeNote(pick: Rect, height: number, bounds: Rect, prefer: "left" | "right"): NotePlace {
  const fullHeight = Math.max(0, bounds.bottom - bounds.top - 2 * MARGIN);
  const fullWidth = Math.max(0, bounds.right - bounds.left - 2 * MARGIN);
  // Only count the gap between the pick and the edge that is actually on screen.
  const room: Record<Way, number> = {
    right: clamp(bounds.right - MARGIN - (pick.right + GAP), 0, fullWidth),
    left: clamp(pick.left - GAP - (bounds.left + MARGIN), 0, fullWidth),
    below: clamp(bounds.bottom - MARGIN - (pick.bottom + GAP), 0, fullHeight),
    above: clamp(pick.top - GAP - (bounds.top + MARGIN), 0, fullHeight),
  };
  const sides = prefer === "left" ? (["left", "right"] as const) : (["right", "left"] as const);
  const across = (way: "left" | "right", width: number, cramped: boolean): NotePlace => {
    const left = clamp(way === "right" ? pick.right + GAP : pick.left - GAP - width,
      bounds.left + MARGIN, bounds.right - MARGIN - width);
    const top = clamp(pick.top, bounds.top + MARGIN, bounds.bottom - MARGIN - Math.min(height, fullHeight));
    return { left, top, width, maxHeight: Math.max(0, fullHeight), cramped };
  };
  const along = (way: "below" | "above", cramped: boolean): NotePlace => {
    const width = Math.min(NOTE_WIDTH, fullWidth);
    const left = clamp((pick.left + pick.right) / 2 - width / 2, bounds.left + MARGIN, bounds.right - MARGIN - width);
    const shown = Math.min(height, room[way]);
    const top = clamp(way === "below" ? pick.bottom + GAP : pick.top - GAP - shown,
      bounds.top + MARGIN, bounds.bottom - MARGIN - shown);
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
  const ways = ([...sides, "below", "above"] as const)
    .filter((way) => room[way] >= (way === "left" || way === "right" ? CRAMPED_WIDTH : CRAMPED_HEIGHT));
  if (!ways.length) {
    const width = Math.min(NOTE_WIDTH, fullWidth);
    return {
      left: clamp((pick.left + pick.right) / 2 - width / 2, bounds.left + MARGIN, bounds.right - MARGIN - width),
      top: bounds.bottom - MARGIN - Math.min(height, fullHeight), width, maxHeight: fullHeight, cramped: false,
    };
  }
  const area = (way: Way) => room[way] * (way === "left" || way === "right" ? fullHeight : fullWidth);
  const best = ways.reduce((most, way) => area(way) > area(most) ? way : most);
  return best === "below" || best === "above" ? along(best, true) : across(best, room[best], true);
}

export function overlaps(a: Rect, b: Rect) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}
