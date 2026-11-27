/** Look of a note label. It is drawn in screen pixels, so it keeps this size at every zoom. */
export const NOTE_FONT_SIZE = 13;
export const NOTE_LINE_HEIGHT = 17;
export const NOTE_PAD_X = 9;
export const NOTE_PAD_Y = 5;
export const NOTE_RADIUS = 7;
export const NOTE_FONT_FAMILY =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
export const NOTE_FONT = `600 ${NOTE_FONT_SIZE}px ${NOTE_FONT_FAMILY}`;
/** The editor and the label are at least this wide, so an empty note is still a visible target. */
export const NOTE_MIN_WIDTH = 72;

export interface NoteMetrics {
  lines: string[];
  /** Outer size of the label in screen pixels, padding included. */
  width: number;
  height: number;
}

let context: CanvasRenderingContext2D | null | undefined;

function measureLine(line: string): number {
  if (context === undefined) {
    context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    if (context) context.font = NOTE_FONT;
  }
  if (context) {
    const measured = context.measureText(line).width;
    if (measured > 0 || line === "") return measured;
  }
  return line.length * NOTE_FONT_SIZE * 0.58;
}

/** The size a note's text takes as a label. One source for the label, its hit area, its outline and the editor. */
export function measureNote(text: string): NoteMetrics {
  const lines = text.split("\n");
  const textWidth = Math.max(...lines.map(measureLine));
  return {
    lines,
    width: Math.max(NOTE_MIN_WIDTH, Math.ceil(textWidth) + NOTE_PAD_X * 2),
    height: lines.length * NOTE_LINE_HEIGHT + NOTE_PAD_Y * 2,
  };
}
