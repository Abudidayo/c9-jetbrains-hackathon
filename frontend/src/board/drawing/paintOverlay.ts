import type { Pen } from "./pen";
import { roundedRectPath } from "./paintNote";
import type { Rect } from "./itemGeometry";

export const SELECTION_COLOR = "#4ea7fc";
/** Space between a selected drawing's outline box and the drawing, in screen pixels (beyond half the stroke). */
export const OUTLINE_GAP_PX = 6;
const LINE_PX = 1.5;

/** Strokes a box twice, a dark under-line first, so the selection reads on light and dark parts of the map. */
function strokeBox(pen: Pen, scale: number, path: () => void): void {
  for (const [width, color] of [
    [LINE_PX + 2, "rgba(8, 10, 14, 0.55)"],
    [LINE_PX, SELECTION_COLOR],
  ] as const) {
    pen.beginPath();
    path();
    pen.setAttr("lineWidth", width / scale);
    pen.setAttr("strokeStyle", color);
    pen.stroke();
  }
}

/**
 * Outline around a drawing, in stage coordinates: its bounding box grown by half its stroke and a gap, with a constant
 * on-screen line width. `strokePx` is the drawing's on-screen stroke width.
 */
export function paintDrawingOutline(pen: Pen, bounds: Rect, strokePx: number, scale: number): void {
  const grow = (strokePx / 2 + OUTLINE_GAP_PX) / scale;
  pen.save();
  pen.setAttr("lineJoin", "round");
  strokeBox(pen, scale, () => {
    pen.rect(bounds.x - grow, bounds.y - grow, bounds.width + grow * 2, bounds.height + grow * 2);
  });
  pen.restore();
}

/** Outline around a note label (screen pixels, label at the origin). */
export function paintNoteOutline(pen: Pen, width: number, height: number): void {
  pen.save();
  strokeBox(pen, 1, () => roundedRectPath(pen, width, height, 9, 3));
  pen.restore();
}

/** The marquee rectangle in stage coordinates. */
export function paintMarquee(pen: Pen, bounds: Rect, scale: number): void {
  pen.save();
  pen.beginPath();
  pen.rect(bounds.x, bounds.y, bounds.width, bounds.height);
  pen.setAttr("fillStyle", "rgba(78, 167, 252, 0.14)");
  pen.fill();
  pen.setAttr("lineWidth", LINE_PX / scale);
  pen.setAttr("strokeStyle", SELECTION_COLOR);
  pen.stroke();
  pen.restore();
}
