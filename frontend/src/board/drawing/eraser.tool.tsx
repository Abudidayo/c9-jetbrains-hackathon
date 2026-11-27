import type { Point } from "@/board/stage/viewMath";
import type { ToolDefinition } from "@/shell/ToolRail/toolRegistry";
import { getVisibleBoardItems } from "@/notes/visibility";
import { useAppStore } from "@/store";
import { listenForEscape } from "./escapeKey";
import { EraserIcon } from "./icons";
import { topItemAtScreenPoint } from "./itemGeometry";
import { getBoardProjection } from "./projection";

/** Pointer positions this far apart (screen px) or less are checked along the way, so a fast drag skips nothing. */
const SAMPLE_STEP_PX = 4;

let last: Point | null = null;
let stopEscape: (() => void) | null = null;

const store = () => useAppStore.getState();

/** Removes the topmost item at each of the points between two screen positions. */
function eraseBetween(from: Point, to: Point): void {
  const projection = getBoardProjection();
  if (!projection) return;
  const space = { project: projection.toScreen, scale: projection.scale };
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / SAMPLE_STEP_PX));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const point = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
    const hit = topItemAtScreenPoint(getVisibleBoardItems(store()), point, space);
    if (hit) store().removeBoardItems([hit.id]);
  }
}

/** Erases along the way from the last position, unless the pointer has not moved (a click erases once, on press). */
function eraseTo(point: Point): void {
  if (!last || (last.x === point.x && last.y === point.y)) return;
  eraseBetween(last, point);
  last = point;
}

function finish(): void {
  stopEscape?.();
  stopEscape = null;
  last = null;
}

function abort(): void {
  if (!last) return;
  finish();
  store().cancelBoardGesture();
}

/** Click or drag across items to remove them, of any kind. One press is one undo step. */
const eraserTool: ToolDefinition = {
  id: "eraser",
  label: "Eraser",
  shortcut: "e",
  order: 26,
  icon: <EraserIcon />,
  cursor: "cell",
  onPointerDown(e) {
    abort();
    store().beginBoardGesture();
    last = e.screen;
    stopEscape = listenForEscape(abort);
    eraseBetween(e.screen, e.screen);
  },
  onPointerMove(e) {
    if (!last || (e.buttons & 1) === 0) return;
    eraseTo(e.screen);
  },
  onPointerUp(e) {
    if (!last) return;
    eraseTo(e.screen);
    finish();
    store().endBoardGesture();
  },
  onPointerCancel: abort,
};

export default eraserTool;
