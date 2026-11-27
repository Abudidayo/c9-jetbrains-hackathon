import type { Drawing, Note, Token } from "@/contract/board-doc";
import type { GamePoint } from "@/maps";
import type { Point } from "@/board/stage/viewMath";
import type { BoardItem } from "@/store/boardEditSlice";
import { measureNote } from "./noteMetrics";
import { HIT_SLOP_PX, strokeScreenPx } from "./strokeSizing";

/** How far from a token's centre it can be picked, in screen pixels (token art is about this big). */
export const TOKEN_RADIUS_PX = 14;
const CIRCLE_SEGMENTS = 48;

/** Moves an item by a vector in game units. Tokens and notes move their anchor, drawings every point. */
export function translateItem<T extends BoardItem>(item: T, dx: number, dy: number): T {
  switch (item.kind) {
    case "drawing":
      return {
        ...item,
        points: item.points.map((v, i) => v + (i % 2 === 0 ? dx : dy)) as Drawing["points"],
      };
    case "token":
    case "note":
      return { ...item, x: item.x + dx, y: item.y + dy };
  }
}

export function drawingPoints(item: Drawing): GamePoint[] {
  const points: GamePoint[] = [];
  for (let i = 0; i + 1 < item.points.length; i += 2)
    points.push({ x: item.points[i]!, y: item.points[i + 1]! });
  return points;
}

/** Everything a hit test or a bounds calculation needs: where game points land (stage-local or screen) and the zoom. */
export interface ItemSpace {
  project: (point: GamePoint) => Point;
  /** Screen pixels per stage-local pixel, for on-screen sizes (stroke width). */
  scale: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The outline of a drawing as polylines in the projected space (circle as a polygon, rect as a closed loop). Used for
 * picking and rectangle tests; painting uses the exact shapes.
 */
export function drawingPolylines(item: Drawing, project: (p: GamePoint) => Point): Point[][] {
  const pts = drawingPoints(item);
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  switch (item.shape) {
    case "line":
    case "arrow":
    case "freehand":
      return [pts.map(project)];
    case "rect": {
      const corners = [first, { x: last.x, y: first.y }, last, { x: first.x, y: last.y }].map(project);
      return [[...corners, corners[0]!]];
    }
    case "circle": {
      const r = Math.hypot(last.x - first.x, last.y - first.y);
      const ring: Point[] = [];
      for (let i = 0; i <= CIRCLE_SEGMENTS; i++) {
        const angle = (i / CIRCLE_SEGMENTS) * Math.PI * 2;
        ring.push(project({ x: first.x + r * Math.cos(angle), y: first.y + r * Math.sin(angle) }));
      }
      return [ring];
    }
  }
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}

export function pointInRect(p: Point, rect: Rect): boolean {
  return p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height;
}

/** Whether the segment touches the rectangle (an end inside, or a crossing of an edge). */
export function segmentIntersectsRect(a: Point, b: Point, rect: Rect): boolean {
  if (pointInRect(a, rect) || pointInRect(b, rect)) return true;
  const { x, y, width, height } = rect;
  const corners: Point[] = [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ];
  const cross = (o: Point, p: Point, q: Point) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  for (let i = 0; i < 4; i++) {
    const c = corners[i]!;
    const d = corners[(i + 1) % 4]!;
    if (cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0) return true;
  }
  return false;
}

/** The label rectangle of a note in screen space (its top left sits on the note's point). */
export function noteScreenRect(note: Note, project: (p: GamePoint) => Point): Rect {
  const at = project(note);
  const { width, height } = measureNote(note.text);
  return { x: at.x, y: at.y, width, height };
}

function tokenScreenRect(token: Token, project: (p: GamePoint) => Point): Rect {
  const at = project(token);
  return {
    x: at.x - TOKEN_RADIUS_PX,
    y: at.y - TOKEN_RADIUS_PX,
    width: TOKEN_RADIUS_PX * 2,
    height: TOKEN_RADIUS_PX * 2,
  };
}

const inflate = (rect: Rect, by: number): Rect => ({
  x: rect.x - by,
  y: rect.y - by,
  width: rect.width + by * 2,
  height: rect.height + by * 2,
});

/** Whether the screen point is on the item, with a little slop so thin lines are easy to hit. `space.project` is game -> screen. */
export function itemContainsScreenPoint(
  item: BoardItem,
  point: Point,
  space: ItemSpace,
  slop = HIT_SLOP_PX,
): boolean {
  switch (item.kind) {
    case "token":
      return (
        Math.hypot(point.x - space.project(item).x, point.y - space.project(item).y) <=
        TOKEN_RADIUS_PX + slop / 2
      );
    case "note":
      return pointInRect(point, inflate(noteScreenRect(item, space.project), 2));
    case "drawing": {
      const reach = strokeScreenPx(item.width, space.scale) / 2 + slop;
      return drawingPolylines(item, space.project).some((line) => {
        if (line.length === 1) return Math.hypot(point.x - line[0]!.x, point.y - line[0]!.y) <= reach;
        return line.some((p, i) => i > 0 && distanceToSegment(point, line[i - 1]!, p) <= reach);
      });
    }
  }
}

/** The topmost item at a screen point (later items are on top), or undefined. */
export function topItemAtScreenPoint(
  items: readonly BoardItem[],
  point: Point,
  space: ItemSpace,
  slop?: number,
): BoardItem | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    if (itemContainsScreenPoint(items[i]!, point, space, slop)) return items[i];
  }
  return undefined;
}

/** Whether the item touches a screen rectangle (a marquee). */
export function itemIntersectsScreenRect(item: BoardItem, rect: Rect, space: ItemSpace): boolean {
  switch (item.kind) {
    case "token":
      return rectsOverlap(tokenScreenRect(item, space.project), rect);
    case "note":
      return rectsOverlap(noteScreenRect(item, space.project), rect);
    case "drawing": {
      const reach = strokeScreenPx(item.width, space.scale) / 2;
      const grown = inflate(rect, reach);
      return drawingPolylines(item, space.project).some((line) =>
        line.length === 1
          ? pointInRect(line[0]!, grown)
          : line.some((p, i) => i > 0 && segmentIntersectsRect(line[i - 1]!, p, grown)),
      );
    }
  }
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
}

/** The bounding box of a drawing's outline in the projected space (stage-local or screen), without stroke width. */
export function drawingBounds(item: Drawing, project: (p: GamePoint) => Point): Rect {
  const points = drawingPolylines(item, project).flat();
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The rectangle between two screen points, whichever way it was dragged. */
export function rectBetween(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

/** The rectangle grown to include the points. */
export function unionWithPoints(rect: Rect, points: readonly Point[]): Rect {
  const xs = [rect.x, rect.x + rect.width, ...points.map((p) => p.x)];
  const ys = [rect.y, rect.y + rect.height, ...points.map((p) => p.y)];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
