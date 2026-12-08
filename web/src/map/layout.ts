import { calloutDisplayName } from "./callouts";
import { MAP_SIZE } from "./projection";
import type { Callout, GamePoint } from "./types";

type Project = (point: GamePoint) => { x: number; y: number };
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

export function playerMarkers<T extends { position: GamePoint | null }>(players: T[], project: Project) {
  const groups = new Map<string, T[]>();
  for (const player of players) {
    if (!player.position) continue;
    const key = `${player.position.x},${player.position.y}`;
    const group = groups.get(key);
    if (group) group.push(player);
    else groups.set(key, [player]);
  }
  return Array.from(groups.values()).flatMap(group => {
    const anchor = project(group[0].position!);
    if (group.length === 1) return [{ player: group[0], anchor, ...anchor }];
    // Neighbouring centres on the ring are 56 units apart (portraits are 48 wide).
    const radius = 28 / Math.sin(Math.PI / group.length);
    const inset = radius + 24;
    const cx = clamp(anchor.x, inset, MAP_SIZE - inset);
    const cy = clamp(anchor.y, inset, MAP_SIZE - inset);
    return group.map((player, i) => {
      const angle = 2 * Math.PI * i / group.length;
      return { player, anchor, x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
    });
  });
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
