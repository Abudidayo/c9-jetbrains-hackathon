import type { Callout } from "./types";

/** "A Main", "Mid Top", "Attacker Side Spawn": the super region and the region, without repeating a shared name. */
export function calloutDisplayName(callout: Pick<Callout, "region" | "superRegion">): string {
  const { region, superRegion } = callout;
  if (superRegion === "" || superRegion === region) return region;
  if (region === "") return superRegion;
  return `${superRegion} ${region}`;
}
