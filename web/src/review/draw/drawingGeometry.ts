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

export function drawingFontSize(drawing: Drawing) {
  return drawing.kind === "Text" ? { Thin: 13, Medium: 15, Thick: 18 }[drawing.size] : 13;
}

export function labelBox(drawing: Drawing & { label: string }, anchor: GamePoint, unit: number) {
  const text = drawing.kind === "Text";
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

export function hitsDrawing(drawing: Drawing, points: GamePoint[], point: GamePoint, unit: number) {
  const [from, to] = points;
  const tolerance = 7 * unit + sizes[drawing.size] / 2;
  if (isLabel(drawing)) {
    const box = labelBox(drawing, from, unit);
    const labelHit = point.x >= box.x && point.x <= box.x + box.width
      && point.y >= box.y && point.y <= box.y + box.height;
    return labelHit || distance(from, point) <= (markerRadius + 4) * unit;
  }
  if (drawing.kind === "Circle") return Math.abs(distance(point, from) - distance(from, to)) <= tolerance;
  const path = outline(drawing, points);
  return path.some((start, index) => segmentDistance(point, start, path[index + 1] ?? start) <= tolerance);
}
