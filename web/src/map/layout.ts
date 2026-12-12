import { calloutDisplayName } from "./callouts";
import { MAP_SIZE } from "./projection";
import type { Callout, GamePoint } from "./types";

type Project = (point: GamePoint) => { x: number; y: number };
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

// Positions and portraits share SVG units, so this distance scales with the rendered map. It is the medium icon size.
export const PORTRAIT_SIZE = 48;

type Marker<T> = { player: T; anchor: GamePoint; x: number; y: number };

const anchorClearance = (size: number) => size / 2 + 5;
// Leave room for the spike badge and focus outline as well as the face.
export const boardMargin = (size: number) => size / 2 + 8;
const distance = (a: GamePoint, b: GamePoint) => Math.hypot(a.x - b.x, a.y - b.y);

function fanOut<T>(group: Marker<T>[], size: number) {
  const spacing = size + 8;
  const clearance = anchorClearance(size);
  const margin = boardMargin(size);
  const centre = {
    x: group.reduce((sum, marker) => sum + marker.anchor.x, 0) / group.length,
    y: group.reduce((sum, marker) => sum + marker.anchor.y, 0) / group.length,
  };
  const spread = Math.max(...group.map(marker => distance(centre, marker.anchor)));
  // Leave room between neighbouring faces and keep the entire recorded cluster inside the ring.
  const radius = Math.max(spacing / (2 * Math.sin(Math.PI / group.length)), spread + clearance);
  const first = group[0].anchor;
  const start = Math.atan2(first.y - centre.y, first.x - centre.x);
  let slots = group.map((_, i) => {
    const angle = start + 2 * Math.PI * i / group.length;
    return { x: centre.x + radius * Math.cos(angle), y: centre.y + radius * Math.sin(angle) };
  });

  if (slots.some(p => p.x < margin || p.y < margin || p.x > MAP_SIZE - margin || p.y > MAP_SIZE - margin)) {
    // At the map edge a full ring may not fit. Choose the nearest spaced slots inside the board
    // that leave the recorded dots clear. The board fits far more slots than a round has players.
    const available: GamePoint[] = [];
    for (let x = margin; x <= MAP_SIZE - margin; x += spacing) {
      for (let y = margin; y <= MAP_SIZE - margin; y += spacing) {
        const point = { x, y };
        if (group.every(marker => distance(point, marker.anchor) >= clearance)) available.push(point);
      }
    }
    available.sort((a, b) => distance(a, centre) - distance(b, centre));
    slots = available.slice(0, group.length);
  }

  // Put each portrait on the side nearest its own recorded position.
  for (const marker of group) {
    const closest = slots.reduce((best, slot) =>
      distance(slot, marker.anchor) < distance(best, marker.anchor) ? slot : best,
    );
    marker.x = closest.x;
    marker.y = closest.y;
    slots.splice(slots.indexOf(closest), 1);
  }
}

// When a portrait must move, leave enough space to see the dot and its leader line.
function insetPortrait(value: number, size: number) {
  const margin = boardMargin(size);
  if (value < margin) return Math.max(margin, value + anchorClearance(size));
  if (value > MAP_SIZE - margin) return Math.min(MAP_SIZE - margin, value - anchorClearance(size));
  return value;
}

export function playerMarkers<T extends { position: GamePoint | null }>(players: T[], project: Project, size = PORTRAIT_SIZE) {
  const clearance = anchorClearance(size);
  const markers = players.flatMap(player => {
    if (!player.position) return [];
    const anchor = project(player.position);
    return [{ player, anchor, x: insetPortrait(anchor.x, size), y: insetPortrait(anchor.y, size) }];
  });

  const groups: Marker<T>[][] = [];
  for (const marker of markers) {
    let group = [marker];
    // A join can bridge two groups, or the expanded fan can reach another portrait.
    // Recheck after each join, preserving each player's recorded anchor for the leader lines.
    for (;;) {
      const index = groups.findIndex(other => other.some(a =>
        group.some(b => distance(a.anchor, b.anchor) < size || distance(a, b) < size
          || distance(a, b.anchor) < clearance || distance(b, a.anchor) < clearance),
      ));
      if (index === -1) break;
      const [neighbour] = groups.splice(index, 1);
      group = [...neighbour, ...group];
      fanOut(group, size);
    }
    groups.push(group);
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
