import { getStroke } from "perfect-freehand";
import type { Drawing } from "@/contract/board-doc";
import type { Point } from "@/board/stage/viewMath";
import type { Pen } from "./pen";
import { HALO_PX, arrowHeadPx, haloColor, strokeScreenPx } from "./strokeSizing";

/** Points closer than this (screen px) are the same point: a drawing that small is not painted. */
const DEGENERATE_PX = 0.5;
/** Hit areas of strokes are at least this wide (screen px). */
export const MIN_HIT_WIDTH_PX = 16;

interface Arrow {
  tip: Point;
  base: Point;
  left: Point;
  right: Point;
}

/** The head of an arrow from `from` to `to` (stage coordinates), sized for `scale`; null for a degenerate arrow. */
export function arrowHead(from: Point, to: Point, strokePx: number, scale: number): Arrow | null {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length * scale < DEGENERATE_PX) return null;
  const head = arrowHeadPx(strokePx);
  // A short arrow shrinks its head so the head never longer than the shaft.
  const headLength = Math.min(head.length / scale, length * 0.85);
  const k = headLength / (head.length / scale);
  const ux = (to.x - from.x) / length;
  const uy = (to.y - from.y) / length;
  const base = { x: to.x - ux * headLength, y: to.y - uy * headLength };
  const half = (head.halfWidth / scale) * k;
  return {
    tip: to,
    base,
    left: { x: base.x - uy * half, y: base.y + ux * half },
    right: { x: base.x + uy * half, y: base.y - ux * half },
  };
}

function isDegenerate(points: readonly Point[], scale: number): boolean {
  const first = points[0]!;
  return points.every((p) => Math.hypot(p.x - first.x, p.y - first.y) * scale < DEGENERATE_PX);
}

function polyline(pen: Pen, points: readonly Point[]): void {
  pen.moveTo(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length; i++) pen.lineTo(points[i]!.x, points[i]!.y);
}

const outlineCache = new WeakMap<readonly Point[], { size: number; outline: number[][] }>();

/** The smoothed outline polygon of a freehand stroke of thickness `size` (stage px), cached per point array. */
function freehandOutline(points: readonly Point[], size: number): number[][] {
  const cached = outlineCache.get(points);
  if (cached?.size === size) return cached.outline;
  const outline = getStroke(
    points.map((p) => [p.x, p.y]),
    { size, thinning: 0, smoothing: 0.6, streamline: 0.35, simulatePressure: false, last: true },
  );
  outlineCache.set(points, { size, outline });
  return outline;
}

function outlinePath(pen: Pen, outline: readonly number[][]): void {
  if (outline.length < 3) return;
  const mid = (a: number[], b: number[]) => [(a[0]! + b[0]!) / 2, (a[1]! + b[1]!) / 2] as const;
  const first = mid(outline[0]!, outline[1]!);
  pen.moveTo(first[0], first[1]);
  for (let i = 1; i < outline.length; i++) {
    const point = outline[i]!;
    const next = mid(point, outline[(i + 1) % outline.length]!);
    pen.quadraticCurveTo(point[0]!, point[1]!, next[0], next[1]);
  }
  pen.closePath();
}

/**
 * Paints a drawing. `points` are the item's points in stage coordinates (the layer is already scaled by `scale`, so a
 * length of N screen pixels is N / scale here). Every stroke gets an outline in a contrasting colour first, so it reads
 * on any part of any map.
 */
export function paintDrawing(pen: Pen, item: Drawing, points: readonly Point[], scale: number): void {
  if (points.length < 2 || isDegenerate(points, scale)) return;
  const strokePx = strokeScreenPx(item.width, scale);
  const stroke = strokePx / scale;
  const halo = (strokePx + HALO_PX * 2) / scale;
  const haloInk = haloColor(item.color);
  const first = points[0]!;
  const last = points[points.length - 1]!;

  pen.save();
  pen.setAttr("lineCap", "round");
  pen.setAttr("lineJoin", "round");

  const strokePasses = (path: () => void) => {
    for (const [width, color] of [
      [halo, haloInk],
      [stroke, item.color],
    ] as const) {
      pen.beginPath();
      path();
      pen.setAttr("lineWidth", width);
      pen.setAttr("strokeStyle", color);
      pen.stroke();
    }
  };

  switch (item.shape) {
    case "line":
      strokePasses(() => polyline(pen, [first, last]));
      break;
    case "arrow": {
      const head = arrowHead(first, last, strokePx, scale);
      // The shaft stops inside the head so its round end never pokes past the tip.
      const shaftEnd = head
        ? { x: (head.base.x * 2 + head.tip.x) / 3, y: (head.base.y * 2 + head.tip.y) / 3 }
        : last;
      strokePasses(() => polyline(pen, [first, shaftEnd]));
      if (head) {
        const triangle = () => {
          pen.moveTo(head.tip.x, head.tip.y);
          pen.lineTo(head.left.x, head.left.y);
          pen.lineTo(head.right.x, head.right.y);
          pen.closePath();
        };
        pen.beginPath();
        triangle();
        pen.setAttr("lineWidth", halo);
        pen.setAttr("strokeStyle", haloInk);
        pen.stroke();
        pen.beginPath();
        triangle();
        pen.setAttr("lineWidth", stroke);
        pen.setAttr("strokeStyle", item.color);
        pen.setAttr("fillStyle", item.color);
        pen.stroke();
        pen.fill();
      }
      break;
    }
    case "rect":
      strokePasses(() => {
        pen.moveTo(first.x, first.y);
        pen.lineTo(last.x, first.y);
        pen.lineTo(last.x, last.y);
        pen.lineTo(first.x, last.y);
        pen.closePath();
      });
      break;
    case "circle": {
      const radius = Math.hypot(last.x - first.x, last.y - first.y);
      strokePasses(() => {
        pen.moveTo(first.x + radius, first.y);
        pen.arc(first.x, first.y, radius, 0, Math.PI * 2);
        pen.closePath();
      });
      break;
    }
    case "freehand": {
      const outline = freehandOutline(points, stroke);
      pen.beginPath();
      outlinePath(pen, outline);
      pen.setAttr("lineWidth", (HALO_PX * 2) / scale);
      pen.setAttr("strokeStyle", haloInk);
      pen.stroke();
      pen.setAttr("fillStyle", item.color);
      pen.fill();
      break;
    }
  }
  pen.restore();
}

/** The area that picks a drawing: its path stroked at least {@link MIN_HIT_WIDTH_PX} wide, plus the arrow head. */
export function paintDrawingHit(
  pen: Pen,
  item: Drawing,
  points: readonly Point[],
  scale: number,
  hitColor: string,
): void {
  if (points.length < 2) return;
  const width = Math.max(MIN_HIT_WIDTH_PX, strokeScreenPx(item.width, scale) + 8) / scale;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  pen.save();
  pen.setAttr("lineCap", "round");
  pen.setAttr("lineJoin", "round");
  pen.setAttr("lineWidth", width);
  pen.setAttr("strokeStyle", hitColor);
  pen.setAttr("fillStyle", hitColor);
  pen.beginPath();
  switch (item.shape) {
    case "line":
    case "arrow":
      polyline(pen, [first, last]);
      break;
    case "freehand":
      polyline(pen, points);
      break;
    case "rect":
      pen.moveTo(first.x, first.y);
      pen.lineTo(last.x, first.y);
      pen.lineTo(last.x, last.y);
      pen.lineTo(first.x, last.y);
      pen.closePath();
      break;
    case "circle":
      pen.arc(first.x, first.y, Math.hypot(last.x - first.x, last.y - first.y), 0, Math.PI * 2);
      break;
  }
  pen.stroke();
  if (item.shape === "arrow") {
    const head = arrowHead(first, last, strokeScreenPx(item.width, scale), scale);
    if (head) {
      pen.beginPath();
      pen.moveTo(head.tip.x, head.tip.y);
      pen.lineTo(head.left.x, head.left.y);
      pen.lineTo(head.right.x, head.right.y);
      pen.closePath();
      pen.fill();
    }
  }
  pen.restore();
}
