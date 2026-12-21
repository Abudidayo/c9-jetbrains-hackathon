import { useRef, useState } from "react";
import type { PointerEvent, RefObject } from "react";
import { MAP_SIZE } from "../../map/projection";
import type { MapProjection } from "../../map/projection";
import type { GamePoint } from "../../map/types";
import { useScreenUnit } from "../../map/useScreenUnit";
import { DrawGlyph } from "./DrawIcon";
import { distance, inset, keepOnMap, labelBox, markerCentre, markerRadius, outline, pickDistance } from "./drawingGeometry";
import type { Box } from "./drawingGeometry";
import { colours, isLabel, isMarker, mergeDrawings, sizes } from "./drawings";
import type { Drawing, Tool } from "./drawings";
import type { DrawingEditor } from "./useDrawingEditor";

const onMap = ({ x, y }: GamePoint) => x >= 0 && y >= 0 && x <= MAP_SIZE && y <= MAP_SIZE;

function DrawingMark({ drawing, project, unit, plateRef }: {
  drawing: Drawing;
  project: MapProjection["project"];
  unit: number;
  plateRef: (plate: HTMLElement | null) => void;
}) {
  const points = drawing.points.map(project);
  const [from, to] = points;
  const colour = colours[drawing.colour];
  const stroke = { stroke: colour, strokeWidth: sizes[drawing.size], fill: "none" };
  if (isLabel(drawing)) {
    const { x, y, width, height, right, fontSize } = labelBox(drawing, from, unit);
    const centre = markerCentre(from, unit);
    return (
      <g data-drawing={drawing.kind} color={colour}>
        {drawing.kind !== "Text" && <g data-marker-icon transform={`translate(${centre.x} ${centre.y}) scale(${unit})`}>
          <circle r={markerRadius} fill="var(--color-canvas)" stroke="currentColor" />
          <g transform={drawing.kind === "Vision" && to
            ? `rotate(${Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI + 90})` : undefined}>
            <g transform="translate(-9 -9) scale(.75)"><DrawGlyph name={drawing.kind} /></g>
          </g>
        </g>}
        {/* Only the plate takes the pointer, so a player under the label's empty space keeps its hover. */}
        <foreignObject x={x} y={y} width={width / unit} height={height / unit} data-drawing-label pointerEvents="none"
          transform={`translate(${x} ${y}) scale(${unit}) translate(${-x} ${-y})`}>
          <div className="draw-map-label" data-align={right ? "left" : "right"} style={{ fontSize, color: colour }}>
            <span ref={plateRef} style={{ pointerEvents: "auto" }}>{drawing.label}</span>
          </div>
        </foreignObject>
      </g>
    );
  }
  if (drawing.kind === "Circle") {
    return <circle data-drawing={drawing.kind} cx={from.x} cy={from.y} r={distance(from, to)} {...stroke} />;
  }
  const path = outline(drawing, points);
  if (path.length === 1) {
    return <circle data-drawing={drawing.kind} cx={from.x} cy={from.y} r={sizes[drawing.size] / 2} fill={colour} />;
  }
  return <polyline data-drawing={drawing.kind} points={path.map(point => `${point.x},${point.y}`).join(" ")}
    {...stroke} strokeLinecap="round" strokeLinejoin="round" />;
}

const noPlate = () => {};

/** The coach's drawings as they were, for a snapshot: drawn the same way, with nothing to pick or move. */
export function StillDrawings({ drawings, view }: { drawings: Drawing[]; view: MapProjection }) {
  const anchor = useRef<SVGGElement>(null);
  const unit = useScreenUnit(anchor);
  return (
    <g ref={anchor} className="draw-still" pointerEvents="none">
      {drawings.map(drawing => (
        <DrawingMark key={drawing.id} drawing={drawing} project={view.project} unit={unit} plateRef={noPlate} />
      ))}
    </g>
  );
}

type Gesture = {
  pointerId: number;
  before: Drawing[];
  start: GamePoint;
  last: GamePoint;
  tool: Tool;
} & (
  | { kind: "edit"; index: number; moved: boolean }
  | { kind: "erase"; erased: Set<number>; plates: Map<Drawing, Box | undefined> }
  | { kind: "add"; drawing: Drawing }
);

type DrawingSurfaceProps = {
  editor: DrawingEditor;
  view: MapProjection;
  surface: RefObject<SVGRectElement | null>;
  /** The erase area a drawing is dragged onto to delete it. */
  eraseArea: RefObject<HTMLElement | null>;
};

export function CoachDrawings({ editor, view, surface, eraseArea }: DrawingSurfaceProps) {
  const { drawings, tool, enabled, colour, size, markerLabel, setCarry } = editor;
  const gesture = useRef<Gesture | null>(null);
  const plates = useRef(new WeakMap<Drawing, HTMLElement>());
  const [preview, setPreview] = useState<{ before: Drawing[]; drawings: Drawing[]; tool: Tool }>();
  const unit = useScreenUnit(surface);
  const { project, unproject } = view;

  function pointerPoint(event: PointerEvent<SVGGElement>) {
    const rect = surface.current?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return null;
    return { x: (event.clientX - rect.left) * MAP_SIZE / rect.width, y: (event.clientY - rect.top) * MAP_SIZE / rect.height };
  }

  function readPoint(event: PointerEvent<SVGGElement>, clamp = false) {
    const point = pointerPoint(event);
    if (!point || (!clamp && !onMap(point))) return null;
    return { x: Math.max(0, Math.min(MAP_SIZE, point.x)), y: Math.max(0, Math.min(MAP_SIZE, point.y)) };
  }

  // The eraser follows the pointer off the map too, so a swipe that leaves the map doesn't run along its edge.
  function gesturePoint(active: Gesture, event: PointerEvent<SVGGElement>) {
    return active.kind === "erase" ? pointerPoint(event) : readPoint(event, true);
  }

  // A label's plate as the browser drew it, in the same units as readPoint. Without a layout to
  // measure, pickDistance estimates the plate instead.
  function drawnPlate(drawing: Drawing): Box | undefined {
    const plate = plates.current.get(drawing);
    const board = surface.current?.getBoundingClientRect();
    const box = plate?.isConnected ? plate.getBoundingClientRect() : undefined;
    if (!board?.width || !board.height || !box?.width || !box.height) return undefined;
    const scaleX = MAP_SIZE / board.width;
    const scaleY = MAP_SIZE / board.height;
    return {
      x: (box.left - board.left) * scaleX, y: (box.top - board.top) * scaleY,
      width: box.width * scaleX, height: box.height * scaleY,
    };
  }

  function measuredPlate(drawing: Drawing) {
    return isLabel(drawing) ? drawnPlate(drawing) : undefined;
  }

  // The nearest drawing in reach; on a tie, the newest, which is drawn on top.
  function hit(list: Drawing[], point: GamePoint, plateOf = measuredPlate) {
    let nearest = -1;
    let best = Infinity;
    for (let index = list.length - 1; index >= 0; index--) {
      const drawing = list[index];
      const gap = pickDistance(drawing, drawing.points.map(project), point, unit, plateOf(drawing));
      if (gap < best) {
        best = gap;
        nearest = index;
      }
    }
    return nearest;
  }

  // The eraser takes the nearest drawing at each point of a swipe. Drawings it already took still
  // count as nearest, so a swipe along one line never takes the line beside it. Labels keep the size
  // they were drawn at when the swipe began, since an erased label is no longer drawn to measure.
  function erase(active: Gesture & { kind: "erase" }, point: GamePoint) {
    const index = hit(active.before, point, drawing => active.plates.get(drawing));
    if (index >= 0) active.erased.add(index);
  }

  function remainingDrawings({ before, erased }: Gesture & { kind: "erase" }) {
    return erased.size ? before.filter((_, index) => !erased.has(index)) : before;
  }

  // Whether the pointer is over the erase area, which is only on screen while a drawing is carried.
  function overEraseArea({ clientX, clientY }: PointerEvent<SVGGElement>) {
    const area = eraseArea.current?.getBoundingClientRect();
    return Boolean(area && clientX >= area.left && clientX <= area.right && clientY >= area.top && clientY <= area.bottom);
  }

  function pointerDown(event: PointerEvent<SVGGElement>) {
    if (!enabled || event.button !== 0 || gesture.current) return;
    const start = readPoint(event);
    if (!start) return;
    const point = unproject(start);
    const base = { pointerId: event.pointerId, before: drawings, start, last: start, tool };
    let next: Gesture;
    if (tool === "Move") {
      const index = hit(drawings, start);
      if (index < 0) return;
      next = { ...base, kind: "edit", index, moved: false };
    } else if (tool === "Text") {
      event.preventDefault();
      editor.setTextPoint(point);
      return;
    } else if (tool === "Erase") {
      const plates = new Map(drawings.map(drawing => [drawing, measuredPlate(drawing)]));
      const erasing = { ...base, kind: "erase" as const, erased: new Set<number>(), plates };
      erase(erasing, start);
      setPreview({ before: drawings, tool, drawings: remainingDrawings(erasing) });
      next = erasing;
    } else {
      const style = { id: crypto.randomUUID(), colour, size };
      const drawing: Drawing = isMarker(tool)
        ? { ...style, kind: tool, points: [unproject(markerCentre(start, unit))], label: markerLabel.trim() || tool }
        // A pen line's width stays on the map too.
        : { ...style, kind: tool, points: tool === "Pen" ? [unproject(inset(start, sizes[size] / 2))] : [point, point] };
      next = { ...base, kind: "add", drawing };
      setPreview({ before: drawings, tool, drawings: [...drawings, drawing] });
    }
    event.preventDefault();
    surface.current?.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    gesture.current = next;
  }

  function update(active: Gesture, next: GamePoint) {
    if (active.kind === "erase") {
      // Sample between events so a quick swipe still reaches drawings it passes over. Off the map it takes nothing.
      const steps = Math.min(512, Math.ceil(distance(active.last, next) / (5 * unit)));
      for (let step = 1; step <= steps; step++) {
        const fraction = step / steps;
        const point = { x: active.last.x + (next.x - active.last.x) * fraction, y: active.last.y + (next.y - active.last.y) * fraction };
        if (onMap(point)) erase(active, point);
      }
      active.last = next;
      return remainingDrawings(active);
    }
    if (active.kind === "edit") {
      if (distance(next, active.start) === 0) return active.before;
      // Use the visible circle or icon, even when the pointer grabbed its edge or label.
      const drawing = active.before[active.index];
      const points = drawing.points.map(project);
      const [from, to] = points;
      const marker = isMarker(drawing.kind);
      const anchor = marker ? markerCentre(from, unit) : from;
      const placed = isLabel(drawing) || drawing.kind === "Circle" ? [anchor] : outline(drawing, points);
      // A line's width and round ends reach half its width past its points, so that stays on the map too.
      const edge = marker ? markerRadius * unit : drawing.kind === "Text" ? 0
        : (drawing.kind === "Circle" ? distance(from, to) : 0) + sizes[drawing.size] / 2;
      const xs = placed.map(point => point.x);
      const ys = placed.map(point => point.y);
      const along = (change: number, low: number, high: number) => Math.max(Math.min(0, -low), Math.min(Math.max(0, MAP_SIZE - high), change));
      const dx = along(next.x - active.start.x, Math.min(...xs) - edge, Math.max(...xs) + edge);
      const dy = along(next.y - active.start.y, Math.min(...ys) - edge, Math.max(...ys) + edge);
      if (dx === 0 && dy === 0) return active.before;
      const start = unproject(from);
      const end = unproject({ x: anchor.x + dx, y: anchor.y + dy });
      return active.before.map((drawing, index): Drawing => {
        if (index !== active.index) return drawing;
        const [first, ...rest] = drawing.points;
        const move = (point: GamePoint) => ({ x: point.x + end.x - start.x, y: point.y + end.y - start.y });
        return { ...drawing, points: [move(first), ...rest.map(move)] };
      });
    }

    const drawing = active.drawing;
    if (drawing.kind === "Pen") {
      if (distance(active.last, next) > .5 * unit) {
        active.drawing = { ...drawing, points: [...drawing.points, unproject(inset(next, sizes[drawing.size] / 2))] };
        active.last = next;
      }
    } else if (drawing.kind === "Vision") {
      const [from] = drawing.points;
      const centre = project(from);
      const dx = next.x - active.start.x;
      const dy = next.y - active.start.y;
      active.drawing = { ...drawing, points: dx || dy ? [from, unproject({ x: centre.x + dx, y: centre.y + dy })] : [from] };
    } else if (!isLabel(drawing) && distance(active.start, next) > 0) {
      const [from, to] = keepOnMap(drawing, [active.start, next]);
      active.drawing = { ...drawing, points: [unproject(from), unproject(to)] };
    } else if (!isLabel(drawing)) {
      active.drawing = { ...drawing, points: [drawing.points[0], drawing.points[0]] };
    }
    return [...active.before, active.drawing];
  }

  function pointerMove(event: PointerEvent<SVGGElement>) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId || active.tool !== tool) return;
    const next = gesturePoint(active, event);
    if (!next) return;
    const moved = update(active, next);
    setPreview({ before: active.before, tool, drawings: moved });
    // The area shows once the drawing has been picked up, not for a click on it.
    if (active.kind === "edit") {
      active.moved ||= distance(next, active.start) > 0;
      if (active.moved) setCarry({ id: active.before[active.index].id, over: overEraseArea(event) });
    }
  }

  function cancel(event: PointerEvent<SVGGElement>) {
    if (gesture.current?.pointerId !== event.pointerId) return;
    gesture.current = null;
    setPreview(undefined);
    setCarry(null);
  }

  function pointerUp(event: PointerEvent<SVGGElement>) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const next = gesturePoint(active, event);
    const dropped = active.kind === "edit" && active.moved && overEraseArea(event);
    cancel(event);
    if (!next || active.tool !== tool) return;
    if (dropped) {
      // Dropped on the erase area: the drawing goes, as a change Undo can bring back.
      const erased = active.before[active.index];
      editor.eraseCarried(active.before.filter(drawing => drawing !== erased), active.before, erased);
      return;
    }
    const result = update(active, next);
    // Judge a new shape by what will be drawn, since an arrow started by an edge is moved back from it.
    if (active.kind === "add" && !isLabel(active.drawing) && active.drawing.kind !== "Pen") {
      const [from, to] = active.drawing.points.map(project);
      if (!to || distance(from, to) < 3 * unit) return;
    }
    editor.commit(result, active.before);
  }

  // Another tab's change can arrive mid-gesture; it shows under the gesture, as it will be saved.
  const visible = preview?.tool !== tool ? drawings
    : preview.before === drawings ? preview.drawings : mergeDrawings(preview.before, preview.drawings, drawings);
  return (
    <g className="coach-drawings" data-move={enabled && tool === "Move"}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
      onPointerCancel={cancel} onLostPointerCapture={cancel}>
      {visible.map(drawing => (
        <g key={drawing.id} opacity={editor.carry?.over && drawing.id === editor.carry.id ? .35 : undefined}>
          <DrawingMark drawing={drawing} project={project} unit={unit}
            plateRef={(plate) => { if (plate) plates.current.set(drawing, plate); }} />
        </g>
      ))}
      <rect ref={surface} className="draw-surface" aria-label="Drawing area" role="group" tabIndex={enabled ? 0 : undefined}
        width={MAP_SIZE} height={MAP_SIZE} fill="transparent" data-tool={tool} data-active={enabled && tool !== "Move"} />
    </g>
  );
}
