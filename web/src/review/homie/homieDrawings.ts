import type { components } from "../../api/schema";
import { MAP_SIZE } from "../../map/projection";
import type { MapProjection } from "../../map/projection";
import type { GamePoint } from "../../map/types";
import { distance, labelPlate, outline, type Box } from "../draw/drawingGeometry";
import type { Drawing } from "../draw/drawings";

export type Mark = components["schemas"]["Mark"];

// How far a label's middle is from what it names, and from another label, in screen pixels.
const labelGap = 18;
const labelStep = 24;

const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** A plan's arrow in two parts, so its line can be dashed and its head stays whole. */
function planArrow(arrow: Drawing, { project, unproject }: MapProjection): Drawing[] {
  const [, tip, left, , right] = outline(arrow, arrow.points.map(project));
  const { id, colour, size, points } = arrow;
  return [
    { id, colour, size, points, kind: "Line" },
    { id: `${id}-head`, colour, size, points: [unproject(left), unproject(tip), unproject(right)], kind: "Pen" },
  ];
}

/**
 * The marks as the coach's drawing shapes. A label follows the arrows or the ring it names, so it goes just below them,
 * or above when the first of them ends lower than it starts, and clear of the labels before it. On its spot it would
 * hide them. Little homie draws at that end, so the label is where its body isn't.
 */
export function drawingsOf(marks: Mark[], view: MapProjection, unit: number) {
  const plates: Box[] = [];
  let named: GamePoint[] = [];
  let end: GamePoint | undefined;
  return marks.map(({ shows, kind, points: [first, ...rest], label }, index): { shows: Mark["shows"]; drawings: Drawing[] } => {
    const own = { id: `homie-${index}`, colour: "White", size: "Medium" } as const;
    const at = view.project(first);
    if (kind !== "Text") {
      const drawing: Drawing = { ...own, points: [first, ...rest], kind };
      const ends = rest.map(view.project);
      end ??= ends[0];
      const reach = kind === "Circle" && ends[0] ? distance(at, ends[0]) : 0;
      named.push(...(reach ? [{ x: at.x - reach, y: at.y - reach }, { x: at.x + reach, y: at.y + reach }] : [at, ...ends]));
      return { shows, drawings: shows === "plan" && kind === "Arrow" ? planArrow(drawing, view) : [drawing] };
    }
    const spot = { ...at };
    let way = -1;
    if (named.length) {
      const xs = named.map(point => point.x);
      const ys = named.map(point => point.y);
      const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
      const gap = labelGap * unit;
      const goesDown = end !== undefined && end.y - at.y > gap;
      if ((!goesDown && bottom + 2 * gap < MAP_SIZE) || top < 2 * gap) way = 1;
      spot.y = way > 0 ? bottom + gap : top - gap;
      // A label reads away from the map's nearer side, so it starts at the shapes' edge on that side.
      spot.x = at.x <= MAP_SIZE / 2 ? Math.min(...xs) : Math.max(...xs);
      named = [];
      end = undefined;
    }
    const drawingAt = (point: GamePoint) => ({ ...own, kind, label: label ?? "", points: [view.unproject(point)] } satisfies Drawing);
    let plate = labelPlate(drawingAt(spot), spot, unit);
    for (let moves = 0; moves < plates.length && plates.some(other => overlap(plate, other)); moves++) {
      spot.y += way * labelStep * unit;
      plate = labelPlate(drawingAt(spot), spot, unit);
    }
    plates.push(plate);
    return { shows, drawings: [drawingAt(spot)] };
  });
}
