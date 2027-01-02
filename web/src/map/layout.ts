import type { MainArea } from "./callouts";
import { MAP_SIZE } from "./projection";
import type { GamePoint } from "./types";

type Project = (point: GamePoint) => { x: number; y: number };
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

// Positions and portraits share SVG units, so this size scales with the rendered map. It is the medium icon size, big
// enough to see on the whole map (Abudi, 2027-01-01). Players standing close overlap, and the one hovered comes to the
// front (D-066).
export const PORTRAIT_SIZE = 48;

/**
 * Where to draw each player's icon: exactly on their place on the map, always. Icons of players standing close overlap;
 * the map never moves an icon off its player's place to keep icons apart (Abudi, 2026-12-16).
 */
export function playerMarkers<T extends { position: GamePoint | null }>(players: T[], project: Project) {
  return players.flatMap(player => player.position ? [{ player, ...project(player.position) }] : []);
}

const NAME_GAP = 4;

type Face = GamePoint & { id: string; name?: string };
type Label = GamePoint & { id: string; name: string; slot: number };
type Box = GamePoint & { width: number; height: number };

/** Keep each name's previous side or row while it fits, then fill the free places around the faces. */
export function placePlayerNames(faces: Face[], portraitSize: number, textSize: number,
  previous: ReadonlyMap<string, number> = new Map(), board: Box = { x: 0, y: 0, width: MAP_SIZE, height: MAP_SIZE }) {
  const radius = portraitSize / 2;
  const height = textSize * 1.2 + NAME_GAP;
  const row = height + 2;
  const below = radius + height / 2 + NAME_GAP;
  const right = board.x + board.width;
  const bottom = board.y + board.height;
  const centres = faces.flatMap(({ id, x, y, name }) => {
    if (name === undefined || x < board.x || x > right || y < board.y || y > bottom) return [];
    // Reserve space for wide Latin letters, square characters and the stroke around the text.
    const width = [...name].reduce((sum, letter) => sum + (letter > "\u024f" ? 1.1 : .78), 0) * textSize + NAME_GAP;
    return [{ id, x, y, name, width }];
  });
  const labels: Label[] = [];
  const occupied: Box[] = faces.map(({ x, y }) => ({ x, y, width: portraitSize, height: portraitSize }));
  function trySlot(face: typeof centres[number], slot: number) {
    const { id, name, width } = face;
    const side = radius + width / 2 + NAME_GAP;
    const x = slot === 2 ? face.x + side : slot === 3 ? face.x - side
      : clamp(face.x, board.x + width / 2, right - width / 2);
    const y = face.y + (slot === 1 ? -below : slot === 2 || slot === 3 ? 0 : below + Math.max(0, slot - 3) * row);
    if (x - width / 2 < board.x || x + width / 2 > right || y - height / 2 < board.y || y + height / 2 > bottom
      || occupied.some(box => Math.abs(x - box.x) < (width + box.width) / 2 && Math.abs(y - box.y) < (height + box.height) / 2)) return false;
    labels.push({ id, name, x, y, slot });
    occupied.push({ x, y, width, height });
    return true;
  }
  // Reserve labels that still fit before a newly displaced one can take their places.
  const unplaced = centres.filter(face => {
    const slot = previous.get(face.id);
    return slot === undefined || !trySlot(face, slot);
  });
  for (const face of unplaced) {
    const slots = 4 + Math.max(0, Math.floor((bottom - face.y - below - height / 2) / row));
    for (let slot = 0; slot < slots; slot++) {
      if (trySlot(face, slot)) break;
    }
  }
  return labels;
}

/**
 * Where to write the map's area names: on their spot, or the nearest free row below or above it, so no two names
 * overlap. `size` is the names' height in map units. The width of a name is the board's: 11 of its 15 units a letter.
 */
export function areaLabels(areas: readonly MainArea[], project: Project, size: number) {
  const labels: { name: string; x: number; y: number; width: number }[] = [];
  const row = 2 * size;
  for (const { name, point } of areas) {
    const width = (name.length * 11 + 10) * size / 15;
    const spot = project(point);
    const x = clamp(spot.x, width / 2, MAP_SIZE - width / 2);
    // Try the area's own spot first, then alternate below and above it a row at a time.
    for (let step = 0; step < 2 * Math.ceil(MAP_SIZE / row); step++) {
      const offset = Math.ceil(step / 2) * (step % 2 ? row : -row);
      const y = clamp(spot.y + offset, size, MAP_SIZE - size);
      if (labels.some(label => Math.abs(x - label.x) < (width + label.width) / 2 && Math.abs(y - label.y) < row - 2)) continue;
      labels.push({ name, x, y, width });
      break;
    }
  }
  return labels;
}
