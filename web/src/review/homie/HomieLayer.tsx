import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DrawIcon } from "../draw/DrawIcon";
import { inset } from "../draw/drawingGeometry";
import type { MapProjection } from "../../map/projection";
import type { GamePoint } from "../../map/types";
import { useScreenUnit } from "../../map/useScreenUnit";
import { useBoardScale } from "../../map/zoom";
import { LittleHomie } from "../littleHomie/LittleHomie";
import type { Mark } from "./homieDrawings";
import { HomieMarks } from "./HomieMarks";
import { drawingPose, feet, tag, walkingPose, writingPose, type Bounds } from "./pose";
import { moveTime, type HomieDrawing, type HomieOut, type HomieWalk } from "./useHomieLayer";
import "./homie.css";

/** A slightly bent way from one point to the other. It stays on the map, as the points that bend it do. */
function curve(from: GamePoint, to: GamePoint, unit: number, bounds: Bounds) {
  const bend = { x: (from.y - to.y) * .22, y: (to.x - from.x) * .22 };
  const by = (along: number, bent: number) => feet({
    x: from.x + (to.x - from.x) * along + bend.x * bent, y: from.y + (to.y - from.y) * along + bend.y * bent,
  }, unit, bounds);
  const [a, b] = [by(.25, 1), by(.7, .6)];
  return Array.from({ length: 25 }, (_, index) => {
    const t = index / 24;
    const at = (axis: "x" | "y") => (1 - t) ** 3 * from[axis] + 3 * (1 - t) ** 2 * t * a[axis]
      + 3 * (1 - t) * t ** 2 * b[axis] + t ** 3 * to[axis];
    return { x: at("x"), y: at("y") };
  });
}

/** Where little homie's feet are in the dock, on the board. */
function dockPlace(board: SVGSVGElement | null | undefined): GamePoint | null {
  const dock = board?.closest(".review-map")?.querySelector(".ask-opener")?.getBoundingClientRect();
  const toBoard = board?.getScreenCTM?.()?.inverse();
  if (!dock || !toBoard) return null;
  const { x, y } = new DOMPoint(dock.left + 32, dock.top + 48).matrixTransform(toBoard);
  return { x, y };
}

/** Little homie itself, out on the map under its name: it walks to a mark, then draws or writes it. */
function HomieOnMap({ state, walk, marks, view }: {
  state: NonNullable<HomieOut>; walk: HomieWalk; marks: Mark[]; view: MapProjection;
}) {
  const body = useRef<SVGGElement>(null);
  const unit = useScreenUnit(body);
  // Zoomed in, it keeps to the part of the map in sight (D-067).
  const { visible } = useBoardScale();
  const [dock, setDock] = useState<GamePoint | null>(null);
  useLayoutEffect(() => setDock(dockPlace(body.current?.ownerSVGElement)), [unit]);
  const { started } = walk;
  const { from, to, pose } = useMemo(() => {
    // It sets out from the dock, or from the map's right edge when there is none.
    const from = walk.from ? feet(view.project(walk.from), unit, visible)
      : dock ?? feet({ x: visible.x + visible.width, y: visible.y + visible.height / 2 }, unit, visible);
    const mark = inset(view.project(walk.to), 0);
    const to = feet(mark, unit, visible);
    const pose = state === "drawing" ? drawingPose(mark, from, marks, walk.count, view, unit, visible)
      : (state === "writing" && writingPose(marks, view, unit, visible)) || walkingPose(from, to);
    return { from, to, pose };
  }, [state, walk, marks, view, unit, dock, visible]);
  useLayoutEffect(() => {
    if (state !== "walking") return;
    const animation = body.current?.animate?.(
      curve(from, to, unit, visible).map(({ x, y }) => ({ transform: `translate(${x}px, ${y}px) scale(${unit})` })),
      { duration: moveTime, easing: "cubic-bezier(.45, .05, .25, 1)", fill: "forwards" },
    );
    // Another tab's map, or one that was turned, takes the walk up where it is.
    if (animation) animation.currentTime = performance.now() - started;
    return () => animation?.cancel();
  }, [state, from, to, unit, started, visible]);
  return (
    <g ref={body} className="homie-out" aria-hidden="true" transform={`translate(${pose.at.x} ${pose.at.y}) scale(${unit})`}>
      {/* The spot it stands on, draws at or hangs from is 32 px across and 48 px down its picture. */}
      <g transform="translate(-32 -48)"><LittleHomie state={state} side={pose.side} /></g>
      <foreignObject x={pose.name.x} y={pose.name.y} width={tag.width} height={tag.height}>
        <div className="homie-name"><span>little homie</span></div>
      </foreignObject>
    </g>
  );
}

/**
 * Little homie's own layer on the review map: what it drew for an answer, and little homie itself while it draws. It is
 * drawn inside the map's own picture, over the coach's drawings, and never takes the pointer.
 */
export const HomieLayer = memo(function HomieLayer({ layer: { marks, state, walk }, view, mapName }: {
  layer: HomieDrawing; view: MapProjection; mapName: string | null;
}) {
  return (
    <g className="homie-layer" pointerEvents="none">
      <HomieMarks marks={marks} view={view} mapName={mapName} />
      {state && walk && <HomieOnMap state={state} walk={walk} marks={marks} view={view} />}
    </g>
  );
});

/** Takes little homie's drawing off the map in one click. The coach's own drawings stay. */
export function ClearHomieDrawing({ layer, clear }: { layer: HomieDrawing; clear: () => void }) {
  const name = "Clear little homie's drawing";
  return layer.marks.length > 0
    && <button type="button" className="homie-clear" aria-label={name} title={name} onClick={clear}><DrawIcon name="Clear" /></button>;
}
