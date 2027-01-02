import { MAP_SIZE } from "../../map/projection";
import type { MapProjection } from "../../map/projection";
import type { GamePoint } from "../../map/types";
import { distance, labelPlate, outline, type Box } from "../draw/drawingGeometry";
import { isLabel, type Drawing } from "../draw/drawings";
import type { HomieSide } from "../littleHomie/art";
import { drawingsOf, type Mark } from "./homieDrawings";

/** The name tag's size, in screen pixels. */
export const tag = { width: 76, height: 20 };

/** Where little homie is on the board and which way it faces, with its name tag's corner in pixels from there. */
export type Pose = { at: GamePoint; side?: HomieSide; name: GamePoint };

// How far each drawing of the character reaches from its place, in screen pixels (littleHomie/art.ts). The pencil itself
// is left out where it draws, as it is meant to touch the mark.
type Reach = [left: number, top: number, right: number, bottom: number];
const drawing: [side: HomieSide | undefined, body: Reach][] = [
  [undefined, [12, -28, 72, 18]],
  ["left", [-72, -28, -12, 18]],
  ["above", [-6, -54, 52, -8]],
  ["above-left", [-52, -54, 6, -8]],
];
const writing: Reach = [-30, 2, 30, 46];

const nameOver = ([left, top, right]: Reach): GamePoint => ({ x: (left + right - tag.width) / 2, y: top - tag.height - 2 });
const nameUnder = ([left, , right, bottom]: Reach): GamePoint => ({ x: (left + right - tag.width) / 2, y: bottom + 2 });

const within = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Where little homie keeps to, in board units: the map, or the part of it in sight when the map is zoomed in. */
export type Bounds = { x: number; y: number; width: number; height: number };
const wholeMap: Bounds = { x: 0, y: 0, width: MAP_SIZE, height: MAP_SIZE };

/** The place for its feet nearest to `point` where all of it, with its name above its head, is on the map. */
export function feet(point: GamePoint, unit: number, bounds: Bounds = wholeMap): GamePoint {
  return {
    x: within(point.x, bounds.x + 40 * unit, bounds.x + bounds.width - 40 * unit),
    y: within(point.y, bounds.y + 68 * unit, bounds.y + bounds.height - 3 * unit),
  };
}

/** Points along what a drawing shows, to see how much of it something would cover. A label's plate has the most. */
function inkOf(shape: Drawing, view: MapProjection, unit: number): GamePoint[] {
  const points = shape.points.map(view.project);
  const [from, to] = points;
  if (isLabel(shape)) {
    const { x, y, width, height } = labelPlate(shape, from, unit);
    return Array.from({ length: 147 }, (_, index) =>
      ({ x: x + width * (index % 21) / 20, y: y + height * Math.floor(index / 21) / 6 }));
  }
  if (shape.kind === "Circle") {
    return Array.from({ length: 24 }, (_, index) => {
      const angle = index * Math.PI / 12;
      return { x: from.x + distance(from, to) * Math.cos(angle), y: from.y + distance(from, to) * Math.sin(angle) };
    });
  }
  return outline(shape, points).flatMap((end, index, line) => index === 0 ? [] : Array.from({ length: 5 }, (_, part) =>
    ({ x: line[index - 1].x + (end.x - line[index - 1].x) * part / 4, y: line[index - 1].y + (end.y - line[index - 1].y) * part / 4 })));
}

const boxAt = (at: GamePoint, [left, top, right, bottom]: Reach, unit: number): Box =>
  ({ x: at.x + left * unit, y: at.y + top * unit, width: (right - left) * unit, height: (bottom - top) * unit });

/**
 * How it stands with its pencil on the mark: on the side where it and its name are on the map and cover the least of the
 * last `count` marks, which are the ones it is drawing. Otherwise its body stays on the side it came from.
 */
export function drawingPose(at: GamePoint, cameFrom: GamePoint, marks: Mark[], count: number, view: MapProjection, unit: number,
  bounds: Bounds = wholeMap): Pose {
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const ink = drawingsOf(marks, view, unit).slice(-count).flatMap(mark => mark.drawings).flatMap(shape => inkOf(shape, view, unit));
  let best: Pose & { cost: number } = { at, name: { x: 0, y: 0 }, cost: Infinity };
  for (const [side, body] of drawing) {
    for (const { x: middle, y } of [nameOver(body), ...(side?.startsWith("above") ? [] : [nameUnder(body)])]) {
      // Near the map's sides the name moves along, so it stays on the map.
      const name = { x: within(middle, (bounds.x - at.x) / unit, (right - at.x) / unit - tag.width), y };
      const boxes = [boxAt(at, body, unit), boxAt(at, [name.x, name.y, name.x + tag.width, name.y + tag.height], unit)];
      const off = boxes.reduce((sum, { x, y, width, height }) => sum + Math.max(0, bounds.x - x) + Math.max(0, bounds.y - y)
        + Math.max(0, x + width - right) + Math.max(0, y + height - bottom), 0);
      const covered = ink.filter(point => boxes.some(({ x, y, width, height }) =>
        point.x > x && point.x < x + width && point.y > y && point.y < y + height)).length;
      const onLeft = side?.endsWith("left") ?? false;
      const cost = off * 10 + covered + (onLeft === cameFrom.x < at.x ? 0 : .5);
      if (cost < best.cost) best = { at, side, name, cost };
    }
  }
  return best;
}

/** How it hangs from the label it writes: the top of its head under the label's middle, its name under its feet. */
export function writingPose(marks: Mark[], view: MapProjection, unit: number, bounds: Bounds = wholeMap): Pose | null {
  const label = drawingsOf(marks, view, unit).at(-1)?.drawings[0];
  if (!label || !isLabel(label)) return null;
  const { x, y, width, height } = labelPlate(label, view.project(label.points[0]), unit);
  const name = nameUnder(writing);
  return { name, at: {
    x: within(x + width / 2, bounds.x + 40 * unit, bounds.x + bounds.width - 40 * unit),
    y: within(y + height, bounds.y, bounds.y + bounds.height - (name.y + tag.height) * unit),
  } };
}

/** How it walks: facing the way it goes, its name above its head. */
export function walkingPose(from: GamePoint, to: GamePoint): Pose {
  return { at: to, side: to.x < from.x ? "left" : undefined, name: nameOver([-32, -44, 32, 2]) };
}
