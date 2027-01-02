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

/** The middle of a player's name: under the portrait, or above it where the map ends, and never past the map's sides. */
export function nameplate(name: string, { x, y }: GamePoint, portraitSize: number, textSize: number) {
  const offset = (portraitSize + textSize) / 2 + NAME_GAP;
  // With the space after it, a Latin letter is about half as wide as the text is tall, and the widest, W and m, 0.7.
  // A letter of another script can be square, as in Chinese.
  const halfWidth = [...name].reduce((sum, letter) => sum + (letter > "\u024f" ? 1.04 : .7), 0) * textSize / 2;
  return {
    x: clamp(x, halfWidth, MAP_SIZE - halfWidth),
    y: y + offset + textSize / 2 <= MAP_SIZE ? y + offset : y - offset,
  };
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
