import type { GamePoint } from "../../map/types";

export const drawTools = {
  Move: "v", Pen: "p", Arrow: "a", Text: "t", Eraser: "e", Line: "l", Rectangle: "r", Circle: "c",
} as const;
export const markerTools = ["Spike", "Vision", "Danger", "Unsure", "Star", "Flag"] as const;
export const colours = { White: "#ece8e1", Red: "#ff4655", Teal: "#2fd9b6", Yellow: "#e9c46a" } as const;
export const sizes = { Thin: 3, Medium: 5, Thick: 9 } as const;

export type DrawTool = keyof typeof drawTools;
export type MarkerTool = typeof markerTools[number];
export type Tool = DrawTool | MarkerTool;
export type Colour = keyof typeof colours;
export type Size = keyof typeof sizes;

type Shape = "Pen" | "Line" | "Arrow" | "Rectangle" | "Circle";
type Placement = "Text" | MarkerTool;
type Points = [GamePoint, ...GamePoint[]];

export type Drawing = {
  colour: Colour;
  size: Size;
  points: Points;
} & ({ kind: Shape } | { kind: Placement; label: string });

export const markerLabelLimit = 24;
export const textLimit = 80;
export const drawingVersion = 1;

export function isMarker(tool: Tool): tool is MarkerTool {
  return markerTools.some(marker => marker === tool);
}

export function isLabel(drawing: Drawing): drawing is Drawing & { kind: Placement; label: string } {
  return "label" in drawing;
}

function isPoint(value: unknown): value is GamePoint {
  return typeof value === "object" && value !== null && "x" in value && "y" in value
    && typeof value.x === "number" && Number.isFinite(value.x)
    && typeof value.y === "number" && Number.isFinite(value.y);
}

function isDrawing(value: unknown): value is Drawing {
  if (typeof value !== "object" || value === null || !("kind" in value) || typeof value.kind !== "string"
    || !("colour" in value) || typeof value.colour !== "string" || !Object.hasOwn(colours, value.colour)
    || !("size" in value) || typeof value.size !== "string" || !Object.hasOwn(sizes, value.size)
    || !("points" in value) || !Array.isArray(value.points) || !value.points.length || !value.points.every(isPoint)) return false;

  switch (value.kind) {
    case "Line": case "Arrow": case "Rectangle": case "Circle":
      return value.points.length === 2 && !("label" in value);
    case "Pen":
      return !("label" in value);
    case "Text": case "Spike": case "Vision": case "Danger": case "Unsure": case "Star": case "Flag":
      return "label" in value && typeof value.label === "string" && value.label.trim().length > 0
        && value.label.length <= (value.kind === "Text" ? textLimit : markerLabelLimit)
        && (value.points.length === 1 || (value.kind === "Vision" && value.points.length === 2));
    default:
      return false;
  }
}

function drawingKey(drawing: Drawing) {
  return JSON.stringify([drawing.kind, drawing.colour, drawing.size, drawing.points.map(({ x, y }) => [x, y]),
    isLabel(drawing) ? drawing.label : null]);
}

function countDrawings(list: Drawing[]) {
  const counts = new Map<string, number>();
  for (const drawing of list) counts.set(drawingKey(drawing), (counts.get(drawingKey(drawing)) ?? 0) + 1);
  return counts;
}

// This tab's drawings plus what another tab or window saved since `synced`, the saved copy this tab
// last matched: drawings added there are kept and drawings removed there stay removed. Drawings are
// compared by what they are. When nothing changed elsewhere, `mine` comes back as it is.
export function keepOthers(synced: Drawing[], mine: Drawing[], saved: Drawing[]): Drawing[] {
  const before = countDrawings(synced);
  const now = countDrawings(saved);
  const removed = new Map<string, number>();
  for (const [key, count] of before) {
    const gone = count - (now.get(key) ?? 0);
    if (gone > 0) removed.set(key, gone);
  }
  const seen = new Map<string, number>();
  const added = saved.filter(drawing => {
    const key = drawingKey(drawing);
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    return nth > (before.get(key) ?? 0);
  });
  if (!removed.size && !added.length) return mine;
  const kept = mine.filter(drawing => {
    const key = drawingKey(drawing);
    const gone = removed.get(key) ?? 0;
    if (gone) removed.set(key, gone - 1);
    return !gone;
  });
  return [...kept, ...added];
}

export function readDrawings(document: unknown): Drawing[] {
  if (typeof document !== "object" || document === null
    || !("schema_version" in document) || document.schema_version !== drawingVersion
    || !("content" in document) || !Array.isArray(document.content) || !document.content.every(isDrawing)) {
    throw new Error("The saved drawings for this game could not be read.");
  }
  return document.content;
}
