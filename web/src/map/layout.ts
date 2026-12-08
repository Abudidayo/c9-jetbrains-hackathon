import { calloutDisplayName } from "./callouts";
import { MAP_SIZE } from "./projection";
import type { Callout, GamePoint } from "./types";

type Project = (point: GamePoint) => { x: number; y: number };
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

// Positions and portraits share SVG units, so this distance scales with the rendered map.
export const PORTRAIT_SIZE = 48;

type Marker<T> = { player: T; anchor: GamePoint; x: number; y: number };

function overlaps(a: GamePoint, b: GamePoint) {
  return Math.hypot(a.x - b.x, a.y - b.y) < PORTRAIT_SIZE;
}

function fanOut<T>(group: Marker<T>[]) {
  const radius = (PORTRAIT_SIZE + 8) / (2 * Math.sin(Math.PI / group.length));
  const inset = radius + PORTRAIT_SIZE / 2;
  const centreX = group.reduce((sum, marker) => sum + marker.anchor.x, 0) / group.length;
  const centreY = group.reduce((sum, marker) => sum + marker.anchor.y, 0) / group.length;
  const cx = clamp(centreX, inset, MAP_SIZE - inset);
  const cy = clamp(centreY, inset, MAP_SIZE - inset);
  group.forEach((marker, i) => {
    const angle = 2 * Math.PI * i / group.length;
    marker.x = cx + radius * Math.cos(angle);
    marker.y = cy + radius * Math.sin(angle);
  });
}

export function playerMarkers<T extends { position: GamePoint | null }>(players: T[], project: Project) {
  const markers = players.flatMap(player => {
    if (!player.position) return [];
    const anchor = project(player.position);
    return [{ player, anchor, ...anchor }];
  });

  const groups: Marker<T>[][] = [];
  for (const marker of markers) {
    let group = [marker];
    // A join can bridge two groups, or the expanded fan can reach another portrait.
    // Recheck after each join, preserving each player's recorded anchor for the leader lines.
    for (;;) {
      const index = groups.findIndex(other => other.some(a =>
        group.some(b => overlaps(a.anchor, b.anchor) || overlaps(a, b)),
      ));
      if (index === -1) break;
      const [neighbour] = groups.splice(index, 1);
      group = [...neighbour, ...group];
      fanOut(group);
    }
    groups.push(group);
  }
  return markers;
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
