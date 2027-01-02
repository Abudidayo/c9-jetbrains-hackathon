import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, RefObject } from "react";
import { polygonPoints } from "../../map/floor";
import type { Floor } from "../../map/floor";
import type { Rotation } from "../../map/orientation";
import { MAP_SIZE } from "../../map/projection";
import type { MapProjection } from "../../map/projection";
import type { GamePoint } from "../../map/types";
import { useMapFloor } from "../../map/useMapFloor";
import { useScreenUnit } from "../../map/useScreenUnit";
import { inSight, useBoardScale } from "../../map/zoom";
import { useLiveRoom, useLiveTopic } from "../../live/LiveContext";
import { sketchesAt } from "../../live/sketches";
import { DrawGlyph } from "./DrawIcon";
import {
  distance, inset, keepOnMap, labelBox, labelPlate, markerCentre, markerRadius, outline, pickDistance, visionAimAt, visionAngle,
  visionDragAngle, visionHandleAt, visionHandleRadius, visionPolygon,
} from "./drawingGeometry";
import type { Box } from "./drawingGeometry";
import { colours, isLabel, isMarker, mergeDrawings, sizes } from "./drawings";
import type { Drawing, Tool } from "./drawings";
import type { DrawingEditor } from "./useDrawingEditor";

const onMap = ({ x, y }: GamePoint) => x >= 0 && y >= 0 && x <= MAP_SIZE && y <= MAP_SIZE;

/** A Vision marker's cone of sight, from its icon to the first wall, fading with distance. It takes no pointer. */
function VisionCone({ points, size, floor, rotation }: {
  points: GamePoint[]; size: Drawing["size"]; floor: Floor | null; rotation: Rotation;
}) {
  const fade = `vision-fade-${useId().replace(/[^\w-]/g, "")}`;
  // An icon can move inward on a smaller board, but sight lines start at the saved map spot.
  const { x, y } = points[0];
  const angle = visionAngle(points);
  const cone = useMemo(() => polygonPoints(visionPolygon({ x, y }, angle, size, floor, rotation)),
    [x, y, angle, size, floor, rotation]);
  if (!cone) return null;
  return (
    <>
      <defs>
        <radialGradient id={fade} gradientUnits="userSpaceOnUse" cx={x} cy={y} r={MAP_SIZE / 2}>
          <stop offset="0" stopColor="currentColor" stopOpacity=".45" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".12" />
        </radialGradient>
      </defs>
      <polygon data-vision-cone points={cone} fill={`url(#${fade})`} pointerEvents="none" />
    </>
  );
}

function DrawingMark({ drawing, tint, project, unit, floor, rotation, plateRef, bounds, shift = 0 }: {
  drawing: Drawing;
  /** A colour of its own in place of the drawing's, for what little homie draws. */
  tint?: string;
  project: MapProjection["project"];
  unit: number;
  floor: Floor | null;
  rotation: Rotation;
  plateRef: (plate: HTMLElement | null) => void;
  /** In a picture, the part of the map it shows, which a label keeps inside, and how far down a label is moved. */
  bounds?: Box;
  shift?: number;
}) {
  const points = drawing.points.map(project);
  const [from] = points;
  const colour = tint ?? colours[drawing.colour];
  // A drawing's shape is on the map and zooms with it; its line grows gently on screen (D-067).
  const { mark } = useBoardScale();
  const stroke = { stroke: colour, strokeWidth: sizes[drawing.size] * mark, fill: "none" };
  if (isLabel(drawing)) {
    const box = labelBox(drawing, from, unit, bounds);
    const { x, width, height, right, fontSize } = box;
    const y = box.y + shift;
    const centre = markerCentre(from, unit);
    return (
      <g data-drawing={drawing.kind} color={colour}>
        {drawing.kind === "Vision" && <VisionCone points={points} size={drawing.size} floor={floor} rotation={rotation} />}
        {drawing.kind !== "Text" && <g data-marker-icon transform={`translate(${centre.x} ${centre.y}) scale(${unit})`}>
          <circle r={markerRadius} fill="var(--color-canvas)" stroke="currentColor" />
          <g transform={drawing.kind === "Vision" ? `rotate(${visionAngle(points) * 180 / Math.PI + 90})` : undefined}>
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
    return <circle data-drawing={drawing.kind} cx={from.x} cy={from.y} r={distance(from, points[1])} {...stroke} />;
  }
  const path = outline(drawing, points);
  if (path.length === 1) {
    return <circle data-drawing={drawing.kind} cx={from.x} cy={from.y} r={sizes[drawing.size] * mark / 2} fill={colour} />;
  }
  return <polyline data-drawing={drawing.kind} points={path.map(point => `${point.x},${point.y}`).join(" ")}
    {...stroke} strokeLinecap="round" strokeLinejoin="round" />;
}

const noPlate = () => {};

// A picture shows the map smaller than the review does, where the whole map is about this many pixels high. Words and
// icons shrink with it, down to a size that still reads.
const LIVE_MAP_HEIGHT = 640;
const SMALLEST_WORDS = .7;

/** How far down each label moves so that no two cover each other, kept inside `bounds`. */
function spreadLabels(drawings: Drawing[], project: MapProjection["project"], unit: number, bounds: Box) {
  const placed: Box[] = [];
  const moves = new Map<string, number>();
  const gap = 2 * unit;
  for (const drawing of drawings) {
    if (!isLabel(drawing)) continue;
    const plate = labelPlate(drawing, project(drawing.points[0]), unit, bounds);
    let shift = 0;
    for (let tries = 0; tries < placed.length; tries++) {
      const y = plate.y + shift;
      const hit = placed.find(other => plate.x < other.x + other.width && plate.x + plate.width > other.x
        && y < other.y + other.height && y + plate.height > other.y);
      if (!hit) break;
      const below = hit.y + hit.height + gap;
      const above = hit.y - plate.height - gap;
      const goDown = y + plate.height / 2 >= hit.y + hit.height / 2;
      const fitsBelow = below + plate.height <= bounds.y + bounds.height;
      shift = (goDown && fitsBelow) || above < bounds.y ? below - plate.y : above - plate.y;
    }
    placed.push({ ...plate, y: plate.y + shift });
    if (shift) moves.set(drawing.id, shift);
  }
  return moves;
}

/**
 * The coach's drawings as they were, for a snapshot: drawn the same way, with nothing to pick or move. In a `picture`,
 * every word shows whole inside it and clear of the others, so none is cut or covered.
 */
export function StillDrawings({ drawings, view, mapName, tint, picture = false }: {
  drawings: Drawing[]; view: MapProjection; mapName: string | null; tint?: string; picture?: boolean;
}) {
  const anchor = useRef<SVGGElement>(null);
  const screenUnit = useScreenUnit(anchor);
  const floor = useMapFloor(mapName);
  const { visible } = useBoardScale();
  const unit = picture
    ? screenUnit * Math.min(1, Math.max(SMALLEST_WORDS, MAP_SIZE / LIVE_MAP_HEIGHT / screenUnit)) : screenUnit;
  const bounds = picture ? visible : undefined;
  const moves = useMemo(() => bounds ? spreadLabels(drawings, view.project, unit, bounds) : undefined,
    [drawings, view.project, unit, bounds]);
  return (
    <g ref={anchor} className="draw-still" pointerEvents="none">
      {drawings.map(drawing => (
        <DrawingMark key={drawing.id} drawing={drawing} tint={tint} project={view.project} unit={unit} floor={floor}
          rotation={view.rotation} plateRef={noPlate} bounds={bounds} shift={moves?.get(drawing.id)} />
      ))}
    </g>
  );
}

type Gesture = {
  pointerId: number;
  place: string | null;
  before: Drawing[];
  start: GamePoint;
  last: GamePoint;
  tool: Tool;
  /** Where the map was on screen when the gesture began. */
  frame: DOMRect;
  /** The drawings as the gesture has left them so far. */
  result: Drawing[];
} & (
  | { kind: "edit"; index: number; moved: boolean }
  | { kind: "aim"; index: number }
  | { kind: "erase"; targets: Drawing[]; erased: Set<string>; plates: Map<Drawing, Box | undefined> }
  | { kind: "add"; drawing: Drawing }
);

type DrawingSurfaceProps = {
  editor: DrawingEditor;
  view: MapProjection;
  floor: Floor | null;
  surface: RefObject<SVGRectElement | null>;
  /** The erase area a drawing is dragged onto to delete it. */
  eraseArea: RefObject<HTMLElement | null>;
};

const turnKeys: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };

/** Degrees clockwise from straight up the screen, as the aim handle says it. */
function bearing(angle: number) {
  return Math.round((angle * 180 / Math.PI + 450) % 360) % 360;
}

export function CoachDrawings({ editor, view, floor, surface, eraseArea }: DrawingSurfaceProps) {
  const { drawings, tool, enabled, colour, size, markerLabel, setCarry } = editor;
  const gesture = useRef<Gesture | null>(null);
  const plates = useRef(new WeakMap<Drawing, HTMLElement>());
  const [preview, setPreview] = useState<{ before: Drawing[]; drawings: Drawing[]; tool: Tool; place: string | null }>();
  const unit = useScreenUnit(surface);
  const scale = useBoardScale();
  const { project, unproject } = view;
  // In a shared game, a drawing shows to the others at this place while it is made or carried (D-068).
  const live = useLiveRoom();
  useLiveTopic(live, "sketch");
  const sketching = useRef(false);
  // Someone else's drawing in the making takes the place of the saved one it changes, or is added, until it is saved.
  const others = sketchesAt(live, editor.place, drawings);
  // Every drawing this map has had, to tell a new drawing of someone else's from one that has been erased.
  const [known, setKnown] = useState<ReadonlySet<string>>(() => new Set());
  if (drawings.some(drawing => !known.has(drawing.id))) setKnown(new Set([...known, ...drawings.map(drawing => drawing.id)]));
  function sketch(drawing: Drawing | null, place = editor.place) {
    if (!live || (!drawing && !sketching.current)) return;
    sketching.current = drawing !== null;
    live.setSketch(drawing && { ...drawing, place: drawing.place ?? place ?? undefined });
  }

  const clearGesture = useEffectEvent(() => {
    gesture.current = null;
    setPreview(undefined);
    setCarry(null);
    sketch(null);
  });

  // The drawing being moved or aimed was erased elsewhere: it is gone from under the pointer, and letting go does nothing.
  useEffect(() => {
    const active = gesture.current;
    if ((active?.kind === "edit" || active?.kind === "aim")
      && !editor.hasDrawing(active.before[active.index].id)) {
      clearGesture();
    }
  });

  useEffect(() => {
    const board = surface.current?.ownerSVGElement;
    if (!board || !enabled) return;
    // Two fingers belong to map gestures. Don't leave a stray mark under the first finger.
    function touchStart(event: TouchEvent) {
      if (event.touches.length > 1 && gesture.current) clearGesture();
    }
    // Move takes a drag only if it picked a drawing or aim handle. An empty spot still scrolls.
    function touchMove(event: TouchEvent) {
      if (event.touches.length === 1 && gesture.current?.tool === "Move") event.preventDefault();
    }
    board.addEventListener("touchstart", touchStart, { passive: true });
    if (tool === "Move") board.addEventListener("touchmove", touchMove, { passive: false });
    return () => {
      board.removeEventListener("touchstart", touchStart);
      board.removeEventListener("touchmove", touchMove);
    };
  }, [enabled, surface, tool]);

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
  function hit(list: (Drawing | null)[], point: GamePoint, plateOf = measuredPlate) {
    let nearest = -1;
    let best = Infinity;
    for (let index = list.length - 1; index >= 0; index--) {
      const drawing = list[index];
      if (!drawing) continue;
      const gap = pickDistance(drawing, drawing.points.map(project), point, unit, plateOf(drawing));
      if (gap < best) {
        best = gap;
        nearest = index;
      }
    }
    return nearest;
  }

  // The eraser takes the nearest drawing at each point of a swipe, where it is on screen: one someone else is
  // carrying is taken where they carry it. Drawings it already took still count as nearest, so a swipe along one line
  // never takes the line beside it. Labels keep the size they were drawn at when the swipe began, since an erased
  // label is no longer drawn to measure.
  function erase(active: Gesture & { kind: "erase" }, point: GamePoint) {
    const index = hit(active.targets, point, drawing => active.plates.get(drawing));
    if (index >= 0) active.erased.add(active.targets[index].id);
  }

  function remainingDrawings({ before, erased }: Gesture & { kind: "erase" }) {
    return before.some(drawing => erased.has(drawing.id)) ? before.filter(drawing => !erased.has(drawing.id)) : before;
  }

  // The Vision marker whose aim handle is under the point; on a tie, the newest, which is drawn on top.
  function handleAt(list: (Drawing | null)[], point: GamePoint) {
    for (let index = list.length - 1; index >= 0; index--) {
      const drawing = list[index];
      if (drawing?.kind !== "Vision") continue;
      const { points } = drawing;
      const handle = visionHandleAt(project(points[0]), visionAngle(points.map(project)), unit);
      if (distance(handle, point) <= (visionHandleRadius + 4) * unit) return index;
    }
    return -1;
  }

  // A Vision marker turned to look at `angle` on the board. Only its way matters, so the aim keeps a handle's distance.
  function aimed(drawing: Drawing, angle: number): Drawing {
    const [from] = drawing.points;
    return { ...drawing, points: [from, unproject(visionAimAt(project(from), angle, unit))] };
  }

  // Whether the pointer is over the erase area, which is only on screen while a drawing is carried.
  function overEraseArea({ clientX, clientY }: PointerEvent<SVGGElement>) {
    const area = eraseArea.current?.getBoundingClientRect();
    return Boolean(area && clientX >= area.left && clientX <= area.right && clientY >= area.top && clientY <= area.bottom);
  }

  function pointerDown(event: PointerEvent<SVGGElement>) {
    if (!enabled || event.button !== 0 || gesture.current || (event.pointerType === "touch" && !event.isPrimary)) return;
    const start = readPoint(event);
    if (!start) return;
    const point = unproject(start);
    const frame = surface.current!.getBoundingClientRect();
    const base = { pointerId: event.pointerId, place: editor.place, before: drawings, start, last: start, tool, frame, result: drawings };
    let next: Gesture;
    if (tool === "Move") {
      // What someone else is carrying can't be picked up too, and isn't where it was saved.
      const free = drawings.map(drawing => others.has(drawing.id) ? null : drawing);
      const aim = handleAt(free, start);
      const index = aim >= 0 ? aim : hit(free, start);
      if (index < 0) return;
      next = aim >= 0 ? { ...base, kind: "aim", index } : { ...base, kind: "edit", index, moved: false };
    } else if (tool === "Text") {
      event.preventDefault();
      editor.setTextPoint(point);
      return;
    } else if (tool === "Erase") {
      const targets = drawings.map(drawing => others.get(drawing.id) ?? drawing);
      const plates = new Map(targets.map(drawing => [drawing, measuredPlate(drawing)]));
      const erasing = { ...base, kind: "erase" as const, targets, erased: new Set<string>(), plates };
      erase(erasing, start);
      erasing.result = remainingDrawings(erasing);
      setPreview({ ...base, drawings: erasing.result });
      next = erasing;
    } else {
      const style = { id: crypto.randomUUID(), colour, size };
      let drawing: Drawing = isMarker(tool)
        ? { ...style, kind: tool, points: [unproject(markerCentre(start, unit))], label: markerLabel.trim() || tool }
        // A pen line's width stays on the map too.
        : { ...style, kind: tool, points: tool === "Pen" ? [unproject(inset(start, sizes[size] / 2))] : [point, point] };
      // A new Vision marker looks straight up the screen until it is aimed.
      if (drawing.kind === "Vision") drawing = aimed(drawing, -Math.PI / 2);
      next = { ...base, kind: "add", drawing, result: [...drawings, drawing] };
      setPreview({ ...base, drawings: next.result });
      sketch(drawing);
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
    if (active.kind === "aim") {
      const drawing = active.before[active.index];
      const points = drawing.points.map(project);
      const centre = markerCentre(points[0], unit);
      if (distance(next, active.start) === 0) return active.before;
      const angle = visionDragAngle(centre, visionAngle(points), active.start, next, unit);
      return active.before.map((item, index) => index === active.index ? aimed(item, angle) : item);
    }
    if (active.kind === "edit") {
      if (distance(next, active.start) === 0) return active.before;
      // Vision moves from its saved floor position. Its icon can sit farther in after a resize.
      // Other markers have only an icon and label, so move those from the displayed centre.
      const drawing = active.before[active.index];
      const points = drawing.points.map(project);
      const [from, to] = points;
      const marker = isMarker(drawing.kind);
      const anchor = marker && drawing.kind !== "Vision" ? markerCentre(from, unit) : from;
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
      // Dragging while placing aims the marker the way the drag goes. A short one leaves it looking up.
      const dx = next.x - active.start.x;
      const dy = next.y - active.start.y;
      active.drawing = aimed(drawing, Math.hypot(dx, dy) >= 3 * unit ? Math.atan2(dy, dx) : -Math.PI / 2);
    } else if (!isLabel(drawing) && distance(active.start, next) > 0) {
      const [from, to] = keepOnMap(drawing, [active.start, next]);
      active.drawing = { ...drawing, points: [unproject(from), unproject(to)] };
    } else if (!isLabel(drawing)) {
      active.drawing = { ...drawing, points: [drawing.points[0], drawing.points[0]] };
    }
    return [...active.before, active.drawing];
  }

  // The map moved or changed size under the pointer since the gesture began: the person followed zoomed, or a tablet
  // was turned. The same spot on screen is now another spot on the map.
  function mapMoved({ frame }: Gesture) {
    const now = surface.current?.getBoundingClientRect();
    return Boolean(now && [now.left - frame.left, now.top - frame.top, now.width - frame.width, now.height - frame.height]
      .some(change => Math.abs(change) > .5));
  }

  function pointerMove(event: PointerEvent<SVGGElement>) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId || active.tool !== tool) return;
    // So no line is drawn across, the gesture ends where it was, and the rest of the drag does nothing.
    if (mapMoved(active)) {
      cancel(event);
      finish(active, active.result);
      return;
    }
    const next = gesturePoint(active, event);
    if (!next) return;
    const moved = update(active, next);
    active.result = moved;
    setPreview({ before: active.before, place: active.place, tool, drawings: moved });
    if (active.kind === "add") sketch(active.drawing, active.place);
    else if (active.kind !== "erase" && moved !== active.before) sketch(moved[active.index], active.place);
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
    sketch(null);
  }

  function pointerUp(event: PointerEvent<SVGGElement>) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const moved = mapMoved(active);
    const next = moved ? null : gesturePoint(active, event);
    const dropped = next && active.kind === "edit" && active.moved && overEraseArea(event);
    cancel(event);
    if ((!next && !moved) || active.tool !== tool) return;
    if (dropped) {
      // Dropped on the erase area: the drawing goes, as a change Undo can bring back.
      const erased = active.before[active.index];
      editor.eraseCarried(active.before.filter(drawing => drawing !== erased), active.before, erased, active.place);
      return;
    }
    finish(active, next ? update(active, next) : active.result);
  }

  function finish(active: Gesture, result: Drawing[]) {
    // Judge a new shape by what will be drawn, since an arrow started by an edge is moved back from it.
    if (active.kind === "add" && !isLabel(active.drawing) && active.drawing.kind !== "Pen") {
      const [from, to] = active.drawing.points.map(project);
      if (!to || distance(from, to) < 3 * unit) return;
    }
    editor.commit(result, active.before, active.place);
  }

  // From the keyboard, a focused aim handle turns its marker in steps, and Delete takes the marker away.
  function aimKey(event: KeyboardEvent<SVGGElement>, id: string) {
    const index = drawings.findIndex(drawing => drawing.id === id);
    if (index < 0 || gesture.current || event.altKey || event.ctrlKey || event.metaKey) return;
    const turn = turnKeys[event.key];
    if (event.key === "Delete" || event.key === "Backspace") {
      editor.commit(drawings.filter((_, other) => other !== index));
      surface.current?.focus();
    } else if (turn) {
      const angle = visionAngle(drawings[index].points.map(project)) + turn * (event.shiftKey ? 45 : 15) * Math.PI / 180;
      editor.commit(drawings.map((drawing, other) => other === index ? aimed(drawing, angle) : drawing));
    } else {
      return;
    }
    event.preventDefault();
  }

  // Another tab's change can arrive mid-gesture; it shows under the gesture, as it will be saved.
  const mine = preview?.tool !== tool || preview.place !== editor.place ? drawings
    : preview.before === drawings ? preview.drawings : mergeDrawings(preview.before, preview.drawings, drawings);
  // A drawing erased here, or by anyone, doesn't come back as someone else's sketch: only a new one shows on its own.
  const visible = others.size ? [...mine.map(drawing => others.get(drawing.id) ?? drawing),
    ...[...others.values()].filter(drawing => !known.has(drawing.id))] : mine;
  const aiming = enabled && tool === "Move";
  return (
    <g className="coach-drawings" data-move={aiming}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
      onPointerCancel={cancel} onLostPointerCapture={cancel}>
      {visible.map(drawing => (
        <g key={drawing.id} data-drawing-id={drawing.id}
          opacity={editor.carry?.over && drawing.id === editor.carry.id ? .35 : undefined}>
          <DrawingMark drawing={drawing} project={project} unit={unit} floor={floor} rotation={view.rotation}
            plateRef={(plate) => { if (plate) plates.current.set(drawing, plate); }} />
        </g>
      ))}
      {aiming && visible.map(drawing => {
        if (drawing.kind !== "Vision") return null;
        const points = drawing.points.map(project);
        const angle = visionAngle(points);
        const handle = visionHandleAt(points[0], angle, unit);
        return (
          <g key={drawing.id} className="draw-aim" data-vision-handle color={colours[drawing.colour]}
            transform={`translate(${handle.x} ${handle.y}) scale(${unit})`} tabIndex={inSight(scale, handle) ? 0 : -1} role="slider"
            aria-label={`Aim ${drawing.label}`} aria-valuemin={0} aria-valuemax={359} aria-valuenow={bearing(angle)}
            aria-valuetext={`${bearing(angle)} degrees from straight up`} onKeyDown={event => aimKey(event, drawing.id)}>
            <circle r={visionHandleRadius + 4} fill="transparent" />
            <circle r={visionHandleRadius} fill="var(--color-canvas)" stroke="currentColor" strokeWidth={2} />
            <circle r={2.5} fill="currentColor" />
          </g>
        );
      })}
      <rect ref={surface} className="draw-surface" aria-label="Drawing area" role="group" tabIndex={enabled ? -1 : undefined}
        width={MAP_SIZE} height={MAP_SIZE} fill="transparent" data-tool={tool} data-active={enabled && tool !== "Move"} />
    </g>
  );
}
