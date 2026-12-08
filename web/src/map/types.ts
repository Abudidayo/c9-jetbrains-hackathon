import type { components } from "../api/schema";

export type GamePoint = components["schemas"]["Position"];

/** A point as a fraction (0..1, y down) of the map image's width and height, before any view rotation. */
export interface NormalizedPoint {
  nx: number;
  ny: number;
}

/** A named spot on a map, in game coordinates. */
export interface Callout {
  /** `regionName`, e.g. "Main". */
  region: string;
  /** `superRegionName`, e.g. "A", "Mid", "Attacker Side". */
  superRegion: string;
  x: number;
  y: number;
}

export interface MapInfo {
  id: string;
  name: string;
  /** The minimap image (square) on valorant-api.com's media host. Never downloaded into the repo. */
  imageUrl: string;
  xMultiplier: number;
  yMultiplier: number;
  xScalarToAdd: number;
  yScalarToAdd: number;
  callouts: readonly Callout[];
}
