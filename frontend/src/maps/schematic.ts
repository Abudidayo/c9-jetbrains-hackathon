import { calloutDisplayName } from "./callouts";
import { gameToNormalized, normalizedToGame } from "./coordinates";
import type { MapInfo } from "./types";

export interface GameBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface SchematicPoint {
  /** "A Main", "Attacker Side Spawn". */
  label: string;
  x: number;
  y: number;
  /** The same spot as a fraction of the (unrotated) map frame, so it lines up with the image when that is shown. */
  nx: number;
  ny: number;
}

export interface Schematic {
  mapId: string;
  points: readonly SchematicPoint[];
  /** Tight box around the callouts, in game coordinates. */
  bounds: GameBounds;
  /** The map frame (the area the image would cover) in game coordinates; draw the grid inside this. */
  frame: GameBounds;
}

/**
 * Everything needed to draw a plain labelled map without Riot art: the callouts as labelled points, the box around
 * them and the frame the image would fill. Built only from the metadata snapshot. `undefined` for a map without
 * callouts.
 */
export function getSchematic(map: MapInfo): Schematic | undefined {
  if (map.callouts.length === 0) return undefined;
  const points = map.callouts.map((callout) => ({
    label: calloutDisplayName(callout),
    x: callout.x,
    y: callout.y,
    ...gameToNormalized(map, callout),
  }));
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const bounds = {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };

  // The image's corners in game coordinates; the multipliers can be negative, so sort rather than assume an order.
  const corners = [
    normalizedToGame(map, { nx: 0, ny: 0 }),
    normalizedToGame(map, { nx: 1, ny: 0 }),
    normalizedToGame(map, { nx: 0, ny: 1 }),
    normalizedToGame(map, { nx: 1, ny: 1 }),
  ];
  const cx = corners.map((c) => c.x);
  const cy = corners.map((c) => c.y);
  const frame = {
    minX: Math.min(...cx),
    maxX: Math.max(...cx),
    minY: Math.min(...cy),
    maxY: Math.max(...cy),
  };
  return { mapId: map.id, points, bounds, frame };
}
