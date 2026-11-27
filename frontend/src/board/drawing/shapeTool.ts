import type { ReactNode } from "react";
import type { Drawing } from "@/contract/board-doc";
import type { GamePoint } from "@/maps";
import type { BoardPointerEvent } from "@/board/stage/boardPointer";
import type { Point } from "@/board/stage/viewMath";
import type { ToolDefinition } from "@/shell/ToolRail/toolRegistry";
import { useAppStore } from "@/store";
import { useDrawingStore } from "./drawingStore";
import { listenForEscape } from "./escapeKey";
import { newItemId } from "./ids";
import { flattenPoints, roundCoord, simplifyStroke } from "./simplify";
import { DRAG_THRESHOLD_PX } from "./strokeSizing";

/** Freehand: a new point is kept only this far (screen px) from the last one, and the stored stroke is simplified to this tolerance. */
export const FREEHAND_MIN_SPACING_PX = 2;
export const FREEHAND_TOLERANCE_PX = 1;
/** Most points a stored stroke may have, and most raw points kept while drawing. */
export const FREEHAND_MAX_POINTS = 400;
const FREEHAND_MAX_RAW = 4000;

export type ShapeKind = Drawing["shape"];

/**
 * Snap the end of a straight line to the nearest 45 degrees, or the end of a rectangle to a square. Done in game
 * coordinates: the game's axes are the map's axes swapped, and the view only turns by quarter turns, so the angles that
 * are multiples of 45 degrees are the same on screen.
 */
export function constrainEnd(shape: ShapeKind, start: GamePoint, end: GamePoint): GamePoint {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (shape === "line" || shape === "arrow") {
    const length = Math.hypot(dx, dy);
    const step = Math.PI / 4;
    const angle = Math.round(Math.atan2(dy, dx) / step) * step;
    return { x: start.x + length * Math.cos(angle), y: start.y + length * Math.sin(angle) };
  }
  if (shape === "rect") {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    return { x: start.x + (dx < 0 ? -side : side), y: start.y + (dy < 0 ? -side : side) };
  }
  return end;
}

interface Session {
  id: string;
  shape: ShapeKind;
  start: GamePoint;
  startScreen: Point;
  lastScreen: Point;
  dragged: boolean;
  /** Raw points of a freehand stroke (game coordinates). */
  raw: GamePoint[];
  stopEscape: () => void;
}

type Points = Drawing["points"];

export interface ShapeToolConfig {
  id: string;
  label: string;
  shortcut: string;
  order: number;
  icon: ReactNode;
  shape: ShapeKind;
}

/**
 * A tool that draws one kind of shape by dragging. The item is created when the pointer goes down and updated while it
 * moves, all inside one board gesture, so a stroke is one undo step. A press that never moves (a click) creates
 * nothing; Escape or a cancelled press removes the stroke.
 */
export function createShapeTool(config: ShapeToolConfig): ToolDefinition {
  let session: Session | null = null;
  const store = () => useAppStore.getState();

  const setPoints = (id: string, points: number[]) =>
    store().updateBoardItem(id, (item) =>
      item.kind === "drawing" ? { ...item, points: points.map(roundCoord) as Points } : item,
    );

  const abort = () => {
    if (!session) return;
    session.stopEscape();
    session = null;
    store().cancelBoardGesture();
  };

  const updateFromPointer = (s: Session, e: BoardPointerEvent) => {
    if (s.shape === "freehand") {
      if (Math.hypot(e.screen.x - s.lastScreen.x, e.screen.y - s.lastScreen.y) < FREEHAND_MIN_SPACING_PX)
        return;
      if (s.raw.length >= FREEHAND_MAX_RAW) s.raw.pop();
      s.raw.push(e.game);
      s.lastScreen = e.screen;
      setPoints(s.id, flattenPoints(s.raw));
      return;
    }
    const end = e.shiftKey ? constrainEnd(s.shape, s.start, e.game) : e.game;
    setPoints(s.id, [s.start.x, s.start.y, end.x, end.y]);
  };

  return {
    id: config.id,
    label: config.label,
    icon: config.icon,
    shortcut: config.shortcut,
    order: config.order,
    cursor: "crosshair",

    onPointerDown(e) {
      if (e.button !== 0) return;
      abort();
      const { color, width } = useDrawingStore.getState();
      const id = newItemId();
      const { x, y } = e.game;
      const item: Drawing = {
        kind: "drawing",
        id,
        shape: config.shape,
        points: [x, y, x, y],
        color,
        width,
        pin: null,
      };
      store().beginBoardGesture();
      store().addBoardItems([item]);
      session = {
        id,
        shape: config.shape,
        start: e.game,
        startScreen: e.screen,
        lastScreen: e.screen,
        dragged: false,
        raw: [e.game],
        stopEscape: listenForEscape(abort),
      };
    },

    onPointerMove(e) {
      const s = session;
      if (!s || (e.buttons & 1) === 0) return;
      if (!s.dragged) {
        if (Math.hypot(e.screen.x - s.startScreen.x, e.screen.y - s.startScreen.y) <= DRAG_THRESHOLD_PX)
          return;
        s.dragged = true;
      }
      updateFromPointer(s, e);
    },

    onPointerUp(e) {
      const s = session;
      if (!s) return;
      if (!s.dragged) {
        abort();
        return;
      }
      if (s.shape === "freehand") {
        s.raw.push(e.game);
        const simplified = simplifyStroke(s.raw, e.pxToGame(FREEHAND_TOLERANCE_PX), FREEHAND_MAX_POINTS);
        setPoints(s.id, flattenPoints(simplified));
      } else {
        updateFromPointer(s, e);
      }
      s.stopEscape();
      session = null;
      store().endBoardGesture();
    },

    onPointerCancel: abort,
  };
}
