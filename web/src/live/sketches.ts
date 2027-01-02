import { isLabel, type Drawing } from "../review/draw/drawings";
import type { LiveRoom } from "./room";

function same(a: Drawing, b: Drawing) {
  return a.kind === b.kind && a.colour === b.colour && a.size === b.size && a.points.length === b.points.length
    && a.points.every((point, index) => point.x === b.points[index].x && point.y === b.points[index].y)
    && (isLabel(a) ? a.label : undefined) === (isLabel(b) ? b.label : undefined);
}

/**
 * The drawings the others are making at `place`, by drawing ID. One they have let go of stays until the same drawing
 * is in `saved`, so it turns into the saved one without a flicker or a double.
 */
export function sketchesAt(room: LiveRoom | null, place: string | null, saved: Drawing[]): Map<string, Drawing> {
  const shown = new Map<string, Drawing>();
  if (!room || place === null || room.here?.place !== place) return shown;
  for (const person of room.people.values()) {
    const sketch = person.sketch;
    if (!sketch || sketch.drawing.place !== place) continue;
    if (!sketch.live) {
      const copy = saved.find(drawing => drawing.id === sketch.drawing.id);
      if (copy && same(copy, sketch.drawing)) continue;
    }
    shown.set(sketch.drawing.id, sketch.drawing);
  }
  return shown;
}

/**
 * The drawings at `place` as they show now: each saved one where someone is carrying it, and the ones being made, as
 * the map draws them. A snapshot taken meanwhile keeps what was on screen.
 */
export function shownDrawings(room: LiveRoom | null, place: string | null, saved: Drawing[]): Drawing[] {
  const others = sketchesAt(room, place, saved);
  if (!others.size) return saved;
  const ids = new Set(saved.map(drawing => drawing.id));
  return [...saved.map(drawing => others.get(drawing.id) ?? drawing),
    ...[...others.values()].filter(drawing => !ids.has(drawing.id))];
}
