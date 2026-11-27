import type { Callout, GamePoint, MapInfo } from "./types";

/** "A Main", "Mid Top", "Attacker Side Spawn": the super region and the region, without repeating a shared name. */
export function calloutDisplayName(callout: Pick<Callout, "region" | "superRegion">): string {
  const { region, superRegion } = callout;
  if (superRegion === "" || superRegion === region) return region;
  if (region === "") return superRegion;
  return `${superRegion} ${region}`;
}

export interface NearestCallout {
  callout: Callout;
  /** Straight-line distance in game units. */
  distance: number;
}

/**
 * The callout closest to a game position, for labels such as "near A Main". Callouts are points (centres of named
 * areas), not regions, so this is a hint and not a proof the position is inside the area. `undefined` for a map
 * without callouts.
 */
export function nearestCallout(map: MapInfo, point: GamePoint): NearestCallout | undefined {
  let best: NearestCallout | undefined;
  for (const callout of map.callouts) {
    const distance = Math.hypot(callout.x - point.x, callout.y - point.y);
    if (best === undefined || distance < best.distance) best = { callout, distance };
  }
  return best;
}
