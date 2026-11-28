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
/** Text wraps past this width (padding not included). */
export const NOTE_MAX_TEXT_WIDTH = 240;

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

/** One typed line as the lines it takes within `maxWidth`: broken at spaces, or inside a word too long for a line. */
function wrapLine(line: string, maxWidth: number): string[] {
  if (measureLine(line) <= maxWidth) return [line];
  const wrapped: string[] = [];
  let current = "";
  for (const word of line.split(" ")) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (measureLine(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current !== "") wrapped.push(current);
    current = word;
    while (measureLine(current) > maxWidth && current.length > 1) {
      let cut = current.length - 1;
      while (cut > 1 && measureLine(current.slice(0, cut)) > maxWidth) cut--;
      wrapped.push(current.slice(0, cut));
      current = current.slice(cut);
    }
  }
  wrapped.push(current);
  return wrapped;
}

/**
 * The size a note's text takes as a label. One source for the label, its hit area, its outline and the editor. Lines
 * longer than {@link NOTE_MAX_TEXT_WIDTH} wrap, so a long note grows down instead of running off the map.
 */
export function measureNote(text: string): NoteMetrics {
  const lines = text.split("\n").flatMap((line) => wrapLine(line, NOTE_MAX_TEXT_WIDTH));
  const textWidth = Math.max(...lines.map(measureLine));
  return {
    lines,
    width: Math.max(NOTE_MIN_WIDTH, Math.ceil(textWidth) + NOTE_PAD_X * 2),
    height: lines.length * NOTE_LINE_HEIGHT + NOTE_PAD_Y * 2,
  };
}
