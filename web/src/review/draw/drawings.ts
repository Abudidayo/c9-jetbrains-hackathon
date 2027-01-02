import type { GamePoint } from "../../map/types";

export const drawTools = { Move: "v", Pen: "p", Arrow: "a", Text: "t", Erase: "e" } as const;
export const markerTools = ["Spike", "Vision", "Danger", "Unsure", "Star", "Flag"] as const;
// The names are saved with each drawing. Red and Teal are the team colours; Yellow is a soft sand, so it never shouts.
export const colours = { White: "#ece8e1", Red: "#f4686c", Teal: "#13ebc9", Yellow: "#d8c48e" } as const;
export const sizes = { Thin: 3, Medium: 5, Thick: 9 } as const;

export type DrawTool = keyof typeof drawTools;
export type MarkerTool = typeof markerTools[number];
export type Tool = DrawTool | MarkerTool;
export type Colour = keyof typeof colours;
export type Size = keyof typeof sizes;

// Line, Rectangle and Circle are no longer offered as tools, but drawings saved with them still open.
type Shape = "Pen" | "Line" | "Arrow" | "Rectangle" | "Circle";
type Placement = "Text" | MarkerTool;
type Points = [GamePoint, ...GamePoint[]];

type DrawingContent = {
  colour: Colour;
  size: Size;
  points: Points;
} & ({ kind: Shape } | { kind: Placement; label: string });

/**
 * `place` is where it was drawn: `Replay:7` for round 7 on the Replay, else the tab (D-068). A drawing saved before
 * places has none and shows everywhere, as it did.
 */
export type Drawing = DrawingContent & { id: string; place?: string };

export const markerLabelLimit = 24;
export const textLimit = 80;
export const drawingVersion = 2;

export function isMarker(kind: string): kind is MarkerTool {
  return markerTools.some(marker => marker === kind);
}

export function isLabel(drawing: Drawing): drawing is Drawing & { kind: Placement; label: string } {
  return "label" in drawing;
}

function isPoint(value: unknown): value is GamePoint {
  return typeof value === "object" && value !== null && "x" in value && "y" in value
    && typeof value.x === "number" && Number.isFinite(value.x)
    && typeof value.y === "number" && Number.isFinite(value.y);
}

function isDrawingContent(value: unknown): value is DrawingContent {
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

export function isDrawing(value: unknown): value is Drawing {
  return isDrawingContent(value) && "id" in value && typeof value.id === "string" && value.id.length > 0
    && (!("place" in value) || (typeof value.place === "string" && value.place.length > 0));
}

/** Shown at `place`: drawn there, or before drawings had places. Null shows everything. */
export function shownAt(drawing: Drawing, place: string | null) {
  return place === null || drawing.place === undefined || drawing.place === place;
}

/**
 * The whole list with the part shown at `place` put in place of what it was: the drawings of other places stay as
 * they are, and in their order. A drawing new to the list gets the place.
 */
export function withPlaceShown(all: Drawing[], shown: Drawing[], place: string | null, stamp = true): Drawing[] {
  if (place === null) return shown;
  const known = new Set(all.map(drawing => drawing.id));
  const placed = stamp
    ? shown.map(drawing => known.has(drawing.id) || drawing.place !== undefined ? drawing : { ...drawing, place })
    : shown.filter(drawing => shownAt(drawing, place));
  const result: Drawing[] = [];
  let added = false;
  for (const drawing of all) {
    if (!shownAt(drawing, place)) result.push(drawing);
    else if (!added) {
      result.push(...placed);
      added = true;
    }
  }
  if (!added) result.push(...placed);
  return result;
}

function sameDrawing(a: Drawing, b: Drawing) {
  return a.kind === b.kind && a.colour === b.colour && a.size === b.size
    && a.points.length === b.points.length && a.points.every(({ x, y }, index) => x === b.points[index].x && y === b.points[index].y)
    && (isLabel(a) ? a.label : undefined) === (isLabel(b) ? b.label : undefined);
}

export function sameDrawings(a: Drawing[], b: Drawing[]) {
  return a === b || (a.length === b.length && a.every((drawing, index) => (
    drawing.id === b[index].id && sameDrawing(drawing, b[index])
  )));
}

export function sameDrawingsInAnyOrder(a: Drawing[], b: Drawing[]) {
  const copies = new Map(b.map(drawing => [drawing.id, drawing]));
  return a.length === b.length && a.every(drawing => sameCopy(drawing, copies.get(drawing.id)));
}

// Keep local edits and take changes from other tabs where this tab left a drawing alone. Erasing
// wins: a drawing another tab erased from the saved drawings since this tab last read them stays
// erased, even where this tab moved it or Undo brought back an older copy of it. A drawing this tab
// erased itself can come back with Undo: another tab erasing it after that removes nothing, since it
// was already gone from the saved drawings.
export function mergeDrawings(base: Drawing[], mine: Drawing[], theirs: Drawing[]): Drawing[] {
  if (sameDrawings(base, theirs)) return mine;
  const before = new Map(base.map(drawing => [drawing.id, drawing]));
  const saved = new Map(theirs.map(drawing => [drawing.id, drawing]));
  const local = new Set(mine.map(drawing => drawing.id));
  const merged: Drawing[] = [];
  for (const drawing of mine) {
    const original = before.get(drawing.id);
    const other = saved.get(drawing.id);
    if (!original) merged.push(drawing);
    else if (!other) continue;
    else if (!sameDrawing(original, drawing)) merged.push(drawing);
    else merged.push(sameDrawing(original, other) ? drawing : other);
  }
  for (const drawing of theirs) {
    if (!before.has(drawing.id) && !local.has(drawing.id)) merged.push(drawing);
  }
  return merged;
}

/**
 * `present` with the change from `from` to `to` made on it: the drawings that change between the two take their copy in
 * `to`, or go where `to` has none, and every other drawing stays as it is now. Undo and Redo use it, so a step changes
 * only what it changed, never a drawing another place changed since (D-068). A drawing the step left that is gone now,
 * or is another copy now, was erased or moved since, as a drawing from before places can be at another place, so it
 * stays as it is.
 */
export function withChange(present: Drawing[], from: Drawing[], to: Drawing[]): Drawing[] {
  const before = new Map(from.map(drawing => [drawing.id, drawing]));
  const after = new Map(to.map(drawing => [drawing.id, drawing]));
  const now = new Map(present.map(drawing => [drawing.id, drawing]));
  const changed = new Set([...before.keys(), ...after.keys()].filter(id => !sameCopy(before.get(id), after.get(id))
    && (!before.has(id) || sameCopy(before.get(id), now.get(id)))));
  if (!changed.size) return present;
  const result = present.filter(drawing => !changed.has(drawing.id));
  // A drawing put back goes after the one it followed in `to`, so it is drawn in the same order as before.
  let at = 0;
  for (const drawing of to) {
    if (changed.has(drawing.id)) result.splice(at++, 0, drawing);
    else {
      const index = result.findIndex(({ id }) => id === drawing.id);
      if (index >= 0) at = index + 1;
    }
  }
  return result;
}

export type UnansweredSave = { theirs: Drawing[]; content: Drawing[] };

function sameCopy(a: Drawing | undefined, b: Drawing | undefined) {
  return a && b ? sameDrawing(a, b) : !a && !b;
}

// A save whose answer never arrived may still have been written. Where the saved drawings show it was,
// its changes count as this tab's own, as if it had answered, so Undo and later edits are not taken for
// another tab's change. A drawing the save added can only be in the saved drawings if the save was
// written, and a save is written whole, so then all of its changes count, even where another tab has
// changed them since. Otherwise a change or an erase counts where the saved drawings hold exactly what the
// save sent: this tab can't tell its own unanswered erase from another tab erasing the same drawing, so it
// counts that erase as its own too.
export function withUnansweredSaves(base: Drawing[], unanswered: UnansweredSave[], theirs: Drawing[]): Drawing[] {
  const saved = new Map(theirs.map(drawing => [drawing.id, drawing]));
  const written = new Map<string, Drawing | undefined>();
  for (const save of unanswered) {
    const before = new Map(save.theirs.map(drawing => [drawing.id, drawing]));
    const sent = new Map(save.content.map(drawing => [drawing.id, drawing]));
    const wasWritten = [...sent.keys()].some(id => !before.has(id) && saved.has(id));
    for (const id of new Set([...before.keys(), ...sent.keys()])) {
      const copy = sent.get(id);
      if (sameCopy(copy, before.get(id))) continue;
      if (wasWritten || sameCopy(copy, saved.get(id))) written.set(id, copy);
    }
  }
  if (!written.size) return base;
  const settled = base.flatMap(drawing => {
    if (!written.has(drawing.id)) return [drawing];
    const copy = written.get(drawing.id);
    return copy ? [copy] : [];
  });
  const known = new Set(base.map(drawing => drawing.id));
  for (const [id, copy] of written) if (copy && !known.has(id)) settled.push(copy);
  return settled;
}

export function readDrawings(document: unknown): Drawing[] {
  if (typeof document === "object" && document !== null && "schema_version" in document
    && "content" in document && Array.isArray(document.content)) {
    const { schema_version, content } = document;
    if (schema_version === 1 && content.every(isDrawingContent)) {
      return content.map((drawing, index) => ({ ...drawing, id: `v1-${index}` }));
    }
    if (schema_version === drawingVersion && content.every(isDrawing)
      && new Set(content.map(drawing => drawing.id)).size === content.length) return content;
  }
  throw new Error("The saved drawings for this game could not be read.");
}

/** What a drawing is called to someone who can't see it, such as in "Erased the note 'Smoke here'". */
export function describeDrawing(drawing: Drawing) {
  if (drawing.kind === "Text") return `the note "${drawing.label}"`;
  if (isLabel(drawing)) return `the ${drawing.kind.toLowerCase()} marker "${drawing.label}"`;
  return `the ${drawing.kind === "Pen" ? "pen line" : drawing.kind.toLowerCase()}`;
}
