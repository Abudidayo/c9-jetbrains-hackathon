import type { Note } from "@/contract/board-doc";
import type { Pen } from "./pen";
import {
  NOTE_FONT,
  NOTE_FONT_SIZE,
  NOTE_LINE_HEIGHT,
  NOTE_PAD_X,
  NOTE_PAD_Y,
  NOTE_RADIUS,
  measureNote,
} from "./noteMetrics";
import { haloColor, textColorOn } from "./strokeSizing";

/** A rounded rectangle path from the origin, size `width` x `height`, grown by `grow` on every side. */
export function roundedRectPath(pen: Pen, width: number, height: number, radius: number, grow = 0): void {
  const x0 = -grow;
  const y0 = -grow;
  const x1 = width + grow;
  const y1 = height + grow;
  const r = radius + grow;
  pen.beginPath();
  pen.moveTo(x0 + r, y0);
  pen.arcTo(x1, y0, x1, y1, r);
  pen.arcTo(x1, y1, x0, y1, r);
  pen.arcTo(x0, y1, x0, y0, r);
  pen.arcTo(x0, y0, x1, y0, r);
  pen.closePath();
}

/** Paints a note label with its top left at the origin, in screen pixels (the caller has made one unit one pixel). */
export function paintNote(pen: Pen, note: Pick<Note, "text" | "color">): void {
  const { lines, width, height } = measureNote(note.text);
  pen.save();
  roundedRectPath(pen, width, height, NOTE_RADIUS);
  pen.setAttr("fillStyle", note.color);
  pen.fill();
  pen.setAttr("lineWidth", 1.5);
  pen.setAttr("strokeStyle", haloColor(note.color));
  pen.stroke();
  pen.setAttr("font", NOTE_FONT);
  pen.setAttr("textBaseline", "top");
  pen.setAttr("fillStyle", textColorOn(note.color));
  lines.forEach((line, i) => {
    pen.fillText(
      line,
      NOTE_PAD_X,
      NOTE_PAD_Y + i * NOTE_LINE_HEIGHT + (NOTE_LINE_HEIGHT - NOTE_FONT_SIZE) / 2 - 1,
    );
  });
  pen.restore();
}

/** The area that picks a note: its label rectangle. */
export function paintNoteHit(pen: Pen, note: Pick<Note, "text">, hitColor: string): void {
  const { width, height } = measureNote(note.text);
  pen.save();
  roundedRectPath(pen, width, height, NOTE_RADIUS);
  pen.setAttr("fillStyle", hitColor);
  pen.fill();
  pen.restore();
}
