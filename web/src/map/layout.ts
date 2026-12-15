import { calloutDisplayName } from "./callouts";
import { MAP_SIZE } from "./projection";
import type { Callout, GamePoint } from "./types";

type Project = (point: GamePoint) => { x: number; y: number };
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

// Positions and portraits share SVG units, so this distance scales with the rendered map. It is the medium icon size.
export const PORTRAIT_SIZE = 48;

const anchorClearance = (size: number) => size / 2 + 5;
// Leave room for the spike badge and focus outline as well as the face.
export const boardMargin = (size: number) => size / 2 + 8;
// Enough rounds of pushing apart for the ten players of a round standing on one spot.
const SPREAD_ROUNDS = 60;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * Where to draw each player's icon: on their place on the map (`anchor`), or pushed aside just enough to keep icons
 * apart, inside the map and off other players' places. Icons push each other apart in proportion to how much they
 * overlap, so as players move the icons move with them a little at a time. They never regroup or swap all at once.
 */
export function playerMarkers<T extends { position: GamePoint | null }>(players: T[], project: Project, size = PORTRAIT_SIZE) {
  const spacing = size + 8;
  const clearance = anchorClearance(size);
  const margin = boardMargin(size);
  const inside = (value: number) => clamp(value, margin, MAP_SIZE - margin);
  const markers = players.flatMap(player => {
    if (!player.position) return [];
    const anchor = project(player.position);
    return [{ player, anchor, x: anchor.x, y: anchor.y }];
  });
  for (const marker of markers) {
    marker.x = inside(marker.x);
    marker.y = inside(marker.y);
  }
  for (let round = 0; markers.length > 1 && round < SPREAD_ROUNDS; round++) {
    for (const [index, a] of markers.entries()) {
      for (const [offset, b] of markers.slice(index + 1).entries()) {
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let gap = Math.hypot(dx, dy);
        if (gap >= spacing) continue;
        if (gap === 0) {
          // Players on one spot part each in their own direction.
          const angle = (index + offset + 1) * GOLDEN_ANGLE;
          [dx, dy, gap] = [Math.cos(angle), Math.sin(angle), 1];
        }
        const push = (spacing - gap) / 2 / gap;
        a.x += dx * push;
        a.y += dy * push;
        b.x -= dx * push;
        b.y -= dy * push;
      }
    }
    for (const marker of markers) {
      for (const other of markers) {
        if (other === marker) continue;
        const dx = marker.x - other.anchor.x;
        const dy = marker.y - other.anchor.y;
        const gap = Math.hypot(dx, dy);
        if (gap > 0 && gap < clearance) {
          marker.x += dx * (clearance - gap) / gap;
          marker.y += dy * (clearance - gap) / gap;
        }
      }
      marker.x = inside(marker.x);
      marker.y = inside(marker.y);
    }
  }
  return markers;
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

export function areaLabels(callouts: readonly Callout[], project: Project) {
  const labels: { name: string; site: boolean; x: number; y: number; width: number }[] = [];
  for (const callout of callouts) {
    const name = calloutDisplayName(callout);
    const site = callout.region === "Site";
    const width = name.length * (site ? 15 : 11) + 8;
    const point = project(callout);
    const x = clamp(point.x, width / 2, MAP_SIZE - width / 2);
    // Try the recorded location first, then alternate below and above it in text-height steps.
    for (let row = 0; row < 2 * Math.ceil(MAP_SIZE / 30); row++) {
      const offset = Math.ceil(row / 2) * (row % 2 ? 30 : -30);
      const y = clamp(point.y + offset, 15, MAP_SIZE - 15);
      if (labels.some(label => Math.abs(x - label.x) < (width + label.width) / 2 && Math.abs(y - label.y) < 28)) continue;
      labels.push({ name, site, x, y, width });
      break;
    }
  }
  return labels;
}
