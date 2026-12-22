import { useMemo, useRef } from "react";
import type { components } from "../../api/schema";
import { MAP_SIZE } from "../../map/projection";
import type { MapProjection } from "../../map/projection";
import type { GamePoint } from "../../map/types";
import { useScreenUnit } from "../../map/useScreenUnit";
import { StillDrawings } from "../draw/CoachDrawings";
import { distance, labelPlate, outline, type Box } from "../draw/drawingGeometry";
import type { Drawing } from "../draw/drawings";
import "./homie.css";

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
 * The marks as the coach's drawing shapes. A label follows the arrows or the ring it names, so it goes just above or
 * below them, whichever is nearer its own spot, and clear of the labels before it. On its spot it would hide them.
 */
function drawingsOf(marks: Mark[], view: MapProjection, unit: number) {
  const plates: Box[] = [];
  let named: GamePoint[] = [];
  return marks.map(({ shows, kind, points: [first, ...rest], label }, index): { shows: Mark["shows"]; drawings: Drawing[] } => {
    const own = { id: `homie-${index}`, colour: "White", size: "Medium" } as const;
    const at = view.project(first);
    if (kind !== "Text") {
      const drawing: Drawing = { ...own, points: [first, ...rest], kind };
      const ends = rest.map(view.project);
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
      if ((at.y - top > bottom - at.y && bottom + 2 * gap < MAP_SIZE) || top < 2 * gap) way = 1;
      spot.y = way > 0 ? bottom + gap : top - gap;
      // A label reads away from the map's nearer side, so it starts at the shapes' edge on that side.
      spot.x = at.x <= MAP_SIZE / 2 ? Math.min(...xs) : Math.max(...xs);
      named = [];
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

/** What little homie draws for an answer: the coach's own drawing shapes, in little homie's colour. A plan is dashed. */
export function HomieMarks({ marks, view, mapName }: { marks: Mark[]; view: MapProjection; mapName: string | null }) {
  const anchor = useRef<SVGGElement>(null);
  const unit = useScreenUnit(anchor);
  const drawn = useMemo(() => drawingsOf(marks, view, unit), [marks, view, unit]);
  return (
    <g ref={anchor} className="homie-marks">
      {(["place", "cast", "plan"] as const).map(shows => {
        const drawings = drawn.filter(mark => mark.shows === shows).flatMap(mark => mark.drawings);
        return drawings.length > 0 && (
          <g key={shows} data-homie-marks={shows}>
            <StillDrawings drawings={drawings} view={view} mapName={mapName} tint="var(--color-homie)" />
          </g>
        );
      })}
    </g>
  );
}
