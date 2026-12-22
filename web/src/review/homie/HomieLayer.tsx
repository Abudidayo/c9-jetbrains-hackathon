import { memo, useLayoutEffect, useRef } from "react";
import { DrawIcon } from "../draw/DrawIcon";
import { inset } from "../draw/drawingGeometry";
import { MAP_SIZE } from "../../map/projection";
import type { MapProjection } from "../../map/projection";
import type { GamePoint } from "../../map/types";
import { useScreenUnit } from "../../map/useScreenUnit";
import { HomieMarks } from "./HomieMarks";
import { moveTime, type CursorMove, type HomieDrawing } from "./useHomieLayer";
import "./homie.css";

// The cursor's size on screen, in pixels: the pointer with its name tag beside it.
const across = 104;
const down = 42;
// The pointer alone, without the name tag.
const tip = 17;

/** A slightly bent way from one point to the other. It stays on the map, as all four points it is made from do. */
function curve(from: GamePoint, to: GamePoint) {
  const bend = { x: (from.y - to.y) * .22, y: (to.x - from.x) * .22 };
  const by = (along: number, bent: number) => inset({
    x: from.x + (to.x - from.x) * along + bend.x * bent, y: from.y + (to.y - from.y) * along + bend.y * bent,
  }, 0);
  const [a, b] = [by(.25, 1), by(.7, .6)];
  return Array.from({ length: 25 }, (_, index) => {
    const t = index / 24;
    const at = (axis: "x" | "y") => (1 - t) ** 3 * from[axis] + 3 * (1 - t) ** 2 * t * a[axis]
      + 3 * (1 - t) * t ** 2 * b[axis] + t ** 3 * to[axis];
    return { x: at("x"), y: at("y") };
  });
}

function HomieCursor({ move, view }: { move: CursorMove; view: MapProjection }) {
  const pointer = useRef<SVGGElement>(null);
  const unit = useScreenUnit(pointer);
  // Its whole pointer stays above the map's bottom edge.
  const place = (point: GamePoint) => {
    const { x, y } = inset(view.project(point), 0);
    return { x, y: Math.min(y, MAP_SIZE - down * unit) };
  };
  const to = place(move.to);
  // It comes in from the map's right edge, where the ask panel is.
  const from = move.from ? place(move.from) : { x: MAP_SIZE - tip * unit, y: MAP_SIZE / 2 };
  // Near the right edge the name tag goes on the pointer's other side, so it stays on the map too.
  const edge = MAP_SIZE - across * unit;
  const flip = to.x > edge || (from.x > edge && to.x > across * unit);
  const { started } = move;
  useLayoutEffect(() => {
    const animation = pointer.current?.animate?.(
      curve({ x: from.x, y: from.y }, { x: to.x, y: to.y })
        .map(({ x, y }) => ({ transform: `translate(${x}px, ${y}px) scale(${unit})` })),
      { duration: moveTime, easing: "cubic-bezier(.45, .05, .25, 1)", fill: "forwards" },
    );
    // Another tab's map, or one that was turned, takes the move up where it is.
    if (animation) animation.currentTime = performance.now() - started;
    return () => animation?.cancel();
  }, [from.x, from.y, to.x, to.y, unit, started]);
  return (
    <g ref={pointer} className="homie-cursor" data-leaving={move.leaving || undefined} aria-hidden="true"
      transform={`translate(${to.x} ${to.y}) scale(${unit})`}>
      <path d="M0 0 L5.2 17 L8.6 10.4 L15.6 7.4 Z" />
      <foreignObject x={flip ? -across : 0} y={14} width={across} height={down - 14}>
        <div className="homie-cursor-name" data-flip={flip || undefined}><span>little homie</span></div>
      </foreignObject>
    </g>
  );
}

/**
 * Little homie's own layer on the review map: what it drew for an answer, and its cursor while it draws. It is drawn
 * inside the map's own picture, over the coach's drawings, and never takes the pointer.
 */
export const HomieLayer = memo(function HomieLayer({ layer, view, mapName }: {
  layer: HomieDrawing; view: MapProjection; mapName: string | null;
}) {
  return (
    <g className="homie-layer" pointerEvents="none">
      <HomieMarks marks={layer.marks} view={view} mapName={mapName} />
      {layer.cursor && <HomieCursor move={layer.cursor} view={view} />}
    </g>
  );
});

/** Takes little homie's drawing off the map in one click. The coach's own drawings stay. */
export function ClearHomieDrawing({ layer, clear }: { layer: HomieDrawing; clear: () => void }) {
  const name = "Clear little homie's drawing";
  return layer.marks.length > 0
    && <button type="button" className="homie-clear" aria-label={name} title={name} onClick={clear}><DrawIcon name="Clear" /></button>;
}
