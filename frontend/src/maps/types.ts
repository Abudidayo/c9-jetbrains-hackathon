/** A point in the game's own world units (what MatchTimeline and BoardDoc store). */
export interface GamePoint {
  x: number;
  y: number;
}

/** A point as a fraction (0..1, y down) of the map image's width and height, before any view rotation. */
export interface NormalizedPoint {
  nx: number;
  ny: number;
}

/** A point in image pixels (origin top left). Named `px`/`py` so it cannot be mixed up with a GamePoint. */
export interface PixelPoint {
  px: number;
  py: number;
}

export interface ImageSize {
  width: number;
  height: number;
}

/** Ability slots as valorant-api.com names them, in the order the snapshot lists them. */
export const ABILITY_SLOTS = ["Grenade", "Ability1", "Ability2", "Ultimate", "Passive"] as const;
export type AbilitySlot = (typeof ABILITY_SLOTS)[number];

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

export interface Ability {
  slot: AbilitySlot;
  name: string;
  /** `null` when the game ships no icon for the slot (some passives). */
  iconUrl: string | null;
}

export interface AgentInfo {
  id: string;
  name: string;
  role: string;
  iconUrl: string;
  iconSmallUrl: string;
  abilities: readonly Ability[];
}

/** The committed file `src/maps/data/map-metadata.json`, written by `npm run gen:maps`. */
export interface MapMetadataSnapshot {
  source: { mapsUrl: string; agentsUrl: string; retrievedOn: string };
  maps: readonly MapInfo[];
  agents: readonly AgentInfo[];
}
