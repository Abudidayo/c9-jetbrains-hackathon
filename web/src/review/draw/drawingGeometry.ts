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

export const markerRadius = 12;
const markerGap = 7;

export function markerCentre(point: GamePoint, unit: number) {
  const edge = markerRadius * unit;
  return { x: Math.max(edge, Math.min(MAP_SIZE - edge, point.x)), y: Math.max(edge, Math.min(MAP_SIZE - edge, point.y)) };
}

export function drawingFontSize(drawing: Drawing) {
  return drawing.kind === "Text" ? { Thin: 13, Medium: 15, Thick: 18 }[drawing.size] : 13;
}

export function labelBox(drawing: Drawing & { label: string }, point: GamePoint, unit: number) {
  const text = drawing.kind === "Text";
  const anchor = text ? point : markerCentre(point, unit);
  const gap = text ? 0 : (markerRadius + markerGap) * unit;
  const right = anchor.x <= MAP_SIZE / 2;
  const available = (right ? MAP_SIZE - anchor.x : anchor.x) - gap;
  const font = drawingFontSize(drawing);
  const labelWidth = Math.min(text ? 220 : 156, 8 + drawing.label.length * font * .8);
  const width = Math.max(0, Math.min(available, labelWidth * unit));
  const charsPerLine = Math.max(1, Math.floor((width / unit - 8) / font));
  const lines = Math.ceil(drawing.label.length / charsPerLine);
  const height = Math.min(MAP_SIZE, (6 + font * 1.2 * (lines + 1)) * unit);
  const x = right ? Math.max(0, anchor.x + gap) : Math.min(MAP_SIZE, anchor.x - gap) - width;
  const y = Math.max(0, Math.min(MAP_SIZE - height, anchor.y - height / 2));
  return { x, y, width, height, right };
}

export type Box = { x: number; y: number; width: number; height: number };

// The label box leaves room so text never clips. Only the plate inside it is visible: the text on
// its background, centred on the marker's side (draw.css .draw-map-label). Hit tests use the plate
// as the browser drew it (CoachDrawings). This estimate is only for when it cannot be measured;
// the width per character is a generous average for the label font.
const plateCharWidth = .7;
const plateLineHeight = 1.15;
const platePadding = { x: 8, y: 4 };

export function labelPlate(drawing: Drawing & { label: string }, anchor: GamePoint, unit: number): Box {
  const box = labelBox(drawing, anchor, unit);
  const font = drawingFontSize(drawing);
  const room = Math.max(1, box.width / unit - platePadding.x);
  const text = drawing.label.length * font * plateCharWidth;
  const lines = Math.max(1, Math.ceil(text / room));
  const width = Math.min(box.width, (Math.min(text, room) + platePadding.x) * unit);
  const height = Math.min(box.height, (lines * font * plateLineHeight + platePadding.y) * unit);
  return { x: box.right ? box.x : box.x + box.width - width, y: box.y + (box.height - height) / 2, width, height };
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
