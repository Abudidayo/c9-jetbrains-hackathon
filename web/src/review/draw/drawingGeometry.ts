import { sightPolygon, type Floor } from "../../map/floor";
import type { Rotation } from "../../map/orientation";
import { MAP_SIZE } from "../../map/projection";
import type { GamePoint } from "../../map/types";
import { isLabel, sizes } from "./drawings";
import type { Drawing } from "./drawings";

export function distance(a: GamePoint, b: GamePoint) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function segmentDistance(point: GamePoint, from: GamePoint, to: GamePoint) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared)) : 0;
  return distance(point, { x: from.x + t * dx, y: from.y + t * dy });
}

export function outline(drawing: Drawing, points: GamePoint[]) {
  const [from, to] = points;
  if (drawing.kind === "Rectangle") {
    return [from, { x: to.x, y: from.y }, to, { x: from.x, y: to.y }, from];
  }
  if (drawing.kind === "Arrow") {
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    const length = Math.min(distance(from, to) * .45, 18 + sizes[drawing.size]);
    function wing(offset: number): GamePoint {
      return { x: to.x - length * Math.cos(angle + offset), y: to.y - length * Math.sin(angle + offset) };
    }
    return [from, to, wing(.5), to, wing(-.5)];
  }
  return points;
}

// The nearest point at least `edge` inside every side of the map.
export function inset(point: GamePoint, edge: number): GamePoint {
  return { x: Math.max(edge, Math.min(MAP_SIZE - edge, point.x)), y: Math.max(edge, Math.min(MAP_SIZE - edge, point.y)) };
}

// A new arrow keeps its whole line on the map, as a moved one does: its ends stay half the line's
// width inside the edges, and an arrow whose head would cross an edge moves back by that much.
export function keepOnMap(drawing: Drawing, [start, end]: [GamePoint, GamePoint]): [GamePoint, GamePoint] {
  const edge = sizes[drawing.size] / 2;
  const from = inset(start, edge);
  const to = inset(end, edge);
  const placed = outline(drawing, [from, to]);
  const back = (values: number[]) => {
    const low = Math.min(...values) - edge;
    const high = Math.max(...values) + edge;
    return low < 0 ? -low : high > MAP_SIZE ? MAP_SIZE - high : 0;
  };
  const dx = back(placed.map(point => point.x));
  const dy = back(placed.map(point => point.y));
  return dx || dy ? [{ x: from.x + dx, y: from.y + dy }, { x: to.x + dx, y: to.y + dy }] : [from, to];
}

export const markerRadius = 12;
const markerGap = 7;

export function markerCentre(point: GamePoint, unit: number) {
  return inset(point, markerRadius * unit);
}

// A Vision marker is a cone of sight from its icon (DECISIONS D-053). Size picks how wide it is, as narrow, medium and
// wide cones are separate tools on other planners; Thick is VALORANT's unzoomed view. It reaches to the first wall.
export const visionWidths: Record<Drawing["size"], number> = { Thin: 30, Medium: 60, Thick: 103 };
// How far a cone reaches when the map picture can't be read to find its walls, in map units.
export const visionReachWithoutWalls = 320;
// The aim handle sits this many screen pixels from the icon's centre, along the cone.
export const visionHandleDistance = 48;
export const visionHandleRadius = 7;

/** The way a Vision marker looks, in radians on the board. A marker saved without an aim looks straight up the screen. */
export function visionAngle([from, to]: GamePoint[]) {
  // The displayed icon can shift inward after a resize. Its saved direction never changes with that inset.
  return to && distance(from, to) > 0 ? Math.atan2(to.y - from.y, to.x - from.x) : -Math.PI / 2;
}

/** Keep the saved aim relative to the saved origin, independent of where the handle fits on screen. */
export function visionAimAt(from: GamePoint, angle: number, unit: number) {
  const reach = visionHandleDistance * unit;
  return { x: from.x + Math.cos(angle) * reach, y: from.y + Math.sin(angle) * reach };
}

/** Keep the whole handle reachable. If its usual position would cover the icon, shift it along the edge. */
export function visionHandleAt(from: GamePoint, angle: number, unit: number) {
  const centre = markerCentre(from, unit);
  const edge = (visionHandleRadius + 4) * unit;
  const handle = inset(visionAimAt(centre, angle, unit), edge);
  if (distance(centre, handle) < markerRadius * unit + edge) {
    const axis = Math.abs(Math.sin(angle)) > Math.abs(Math.cos(angle)) ? "x" : "y";
    handle[axis] = centre[axis] + (centre[axis] < MAP_SIZE / 2 ? 1 : -1) * visionHandleDistance * unit;
  }
  return inset(handle, edge);
}

/** Drag the original aim point by the pointer delta, even when the visible handle was moved
 * sideways to fit. Release that offset only as the pointer moves farther out from the icon.
 * Moving across the icon must not undo the turn by pulling the aim back to the displaced handle. */
export function visionDragAngle(centre: GamePoint, angle: number, start: GamePoint, next: GamePoint, unit: number) {
  const aim = visionAimAt(centre, angle, unit);
  const outward = Math.max(0, distance(centre, next) - distance(centre, start));
  const remaining = Math.max(0, 1 - outward / (visionHandleDistance * unit));
  const dx = next.x - centre.x + (aim.x - start.x) * remaining;
  const dy = next.y - centre.y + (aim.y - start.y) * remaining;
  return Math.hypot(dx, dy) < 1e-6 ? angle : Math.atan2(dy, dx);
}

/** The same wall-clipped sight lines for the live board and a snapshot's crop. */
export function visionPolygon(origin: GamePoint, angle: number, size: Drawing["size"], floor: Floor | null, rotation: Rotation) {
  const width = visionWidths[size];
  return sightPolygon({ origin, angle, width, floor, rotation, rays: Math.ceil(width / 1.5),
    reach: floor ? Infinity : visionReachWithoutWalls });
}

function drawingFontSize(drawing: Drawing) {
  return drawing.kind === "Text" ? { Thin: 13, Medium: 15, Thick: 18 }[drawing.size] : 13;
}

// Allow for wide capitals in Barlow and its fallbacks. Keep the line height and padding in step with draw.css.
const labelCharWidth = 1.1;
const labelLineHeight = 1.15;

function labelPadding(width: number) {
  return { x: 2 * Math.min(4, width / 10), y: 2 * Math.min(2, width / 10) };
}

function wrappedLines(label: string, capacity: number) {
  let lines = 1;
  let chars = 0;
  for (const word of label.trim().split(/\s+/)) {
    if (chars && chars + 1 + word.length > capacity) {
      lines++;
      chars = 0;
    }
    chars += chars ? 1 + word.length : word.length;
    const wraps = Math.floor((chars - 1) / capacity);
    lines += wraps;
    chars -= wraps * capacity;
  }
  return lines;
}

/**
 * Where a label is drawn: the box its text may fill, beside its marker or at its point. In a picture of part of the
 * map, `bounds` is that part: the label is wrapped to its width and moved in from its edges, so it shows whole.
 */
export function labelBox(drawing: Drawing & { label: string }, point: GamePoint, unit: number, bounds?: Box) {
  const text = drawing.kind === "Text";
  const anchor = text ? point : markerCentre(point, unit);
  const gap = text ? 0 : (markerRadius + markerGap) * unit;
  const right = anchor.x <= MAP_SIZE / 2;
  const available = Math.max(0, Math.min(MAP_SIZE, bounds?.width ?? MAP_SIZE, (right ? MAP_SIZE - anchor.x : anchor.x) - gap));
  const preferredFont = drawingFontSize(drawing);
  const widthPx = Math.min(available / unit, text ? 220 : 156, 8 + drawing.label.length * preferredFont * labelCharWidth);
  const padding = labelPadding(widthPx);
  const room = widthPx - padding.x;
  const tallest = Math.min(MAP_SIZE, bounds?.height ?? MAP_SIZE);
  let fontSize = Math.min(preferredFont, room / labelCharWidth);
  let height = 0;
  while (fontSize > 0) {
    const capacity = Math.max(1, Math.floor(room / (fontSize * labelCharWidth)));
    const lines = wrappedLines(drawing.label, capacity);
    height = (padding.y + (lines + 1) * fontSize * labelLineHeight) * unit;
    if (height <= tallest) break;
    fontSize *= .9;
  }
  const width = widthPx * unit;
  const x = right ? Math.max(0, anchor.x + gap) : Math.min(MAP_SIZE, anchor.x - gap) - width;
  const y = Math.max(0, Math.min(MAP_SIZE - height, anchor.y - height / 2));
  const box = { x, y, width, height, right, fontSize };
  if (!bounds || !fontSize) return box;
  const plate = plateIn(drawing, box, unit);
  return { ...box, x: x + moveInto(plate.x, plate.width, bounds.x, bounds.width),
    y: y + moveInto(plate.y, plate.height, bounds.y, bounds.height) };
}

/** How far to move something from `start`, `size` long, to be inside `room` from `from`, or to start there if it can't. */
function moveInto(start: number, size: number, from: number, room: number) {
  if (start < from) return from - start;
  return start + size > from + room ? Math.max(from - start, from + room - start - size) : 0;
}

export type Box = { x: number; y: number; width: number; height: number };

// The label box leaves room so text never clips. Only the plate inside it is visible: the text on
// its background, centred on the marker's side (draw.css .draw-map-label). Hit tests use the plate
// as the browser drew it (CoachDrawings). This estimate is only for when it cannot be measured;
// the width per character is a generous average for the label font.
const plateCharWidth = .7;

function plateIn(drawing: Drawing & { label: string }, box: ReturnType<typeof labelBox>, unit: number): Box {
  if (!box.fontSize) return box;
  const padding = labelPadding(box.width / unit);
  const room = Math.max(1, box.width / unit - padding.x);
  const text = drawing.label.length * box.fontSize * plateCharWidth;
  const capacity = Math.max(1, Math.floor(room / (box.fontSize * plateCharWidth)));
  const lines = wrappedLines(drawing.label, capacity);
  const width = Math.min(box.width, (Math.min(text, room) + padding.x) * unit);
  const height = Math.min(box.height, (lines * box.fontSize * labelLineHeight + padding.y) * unit);
  return { x: box.right ? box.x : box.x + box.width - width, y: box.y + (box.height - height) / 2, width, height };
}

export function labelPlate(drawing: Drawing & { label: string }, anchor: GamePoint, unit: number, bounds?: Box): Box {
  return plateIn(drawing, labelBox(drawing, anchor, unit, bounds), unit);
}

// How far the point is from what the coach sees of the drawing, or Infinity when it is out of reach.
// The eraser and Move pick the nearest drawing in reach, so a click on a line never takes a close neighbour.
export function pickDistance(drawing: Drawing, points: GamePoint[], point: GamePoint, unit: number, drawnPlate?: Box) {
  const [from, to] = points;
  if (isLabel(drawing)) {
    // Only what the coach can see counts: the label plate and, for a marker, its icon.
    const plate = drawnPlate ?? labelPlate(drawing, from, unit);
    if (point.x >= plate.x && point.x <= plate.x + plate.width && point.y >= plate.y && point.y <= plate.y + plate.height) {
      return 0;
    }
    const icon = drawing.kind === "Text" ? Infinity : Math.max(0, distance(markerCentre(from, unit), point) - markerRadius * unit);
    return icon <= 4 * unit ? icon : Infinity;
  }
  let centre: number;
  if (drawing.kind === "Circle") {
    centre = Math.abs(distance(point, from) - distance(from, to));
  } else {
    const path = outline(drawing, points);
    centre = Math.min(...path.map((start, index) => segmentDistance(point, start, path[index + 1] ?? start)));
  }
  const ink = Math.max(0, centre - sizes[drawing.size] / 2);
  return ink <= 7 * unit ? ink : Infinity;
}
