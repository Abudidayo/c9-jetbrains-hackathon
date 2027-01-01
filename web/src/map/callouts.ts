import type { Callouts } from "./appearance";
import type { Callout, GamePoint, MapInfo } from "./types";

/** "A Main", "Mid Top", "Attacker Side Spawn": the super region and the region, without repeating a shared name. */
export function calloutDisplayName(callout: Pick<Callout, "region" | "superRegion">): string {
  const { region, superRegion } = callout;
  if (superRegion === "" || superRegion === region) return region;
  if (region === "") return superRegion;
  return `${superRegion} ${region}`;
}

/** One of a map's main areas, as the map names it on the board: a short name at a spot on the map. */
export interface MainArea {
  name: string;
  point: GamePoint;
}

// The parts of a site the board names: the site, and the way in and the room before it.
const SITE_PARTS = ["Site", "Main", "Lobby"];
// A site with no Main is entered by its Long or Short (Bind, Haven), so those are named instead.
const WITHOUT_MAIN = ["Long", "Short"];
// Places the callouts file under Mid that coaches name on their own, as the board names Ascent's Market.
const OWN_NAMES: Readonly<Record<string, readonly string[]>> = { Ascent: ["Market"] };

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * The few areas the board names on a map, in short words, out of the full callouts: each site with its Main (or, without
 * one, its Long and Short) and its Lobby, Mid, and both spawns. Mid is named once, at the Mid callout nearest the middle
 * of them all. The sites come first, then the spawns and Mid, so the most important names keep their own spot.
 */
export function mainAreas(map: Pick<MapInfo, "name" | "callouts">): MainArea[] {
  const sites: MainArea[] = [];
  const parts: MainArea[] = [];
  const bySuperRegion = new Map<string, Callout[]>();
  for (const callout of map.callouts) {
    bySuperRegion.set(callout.superRegion, [...bySuperRegion.get(callout.superRegion) ?? [], callout]);
  }
  for (const [superRegion, callouts] of bySuperRegion) {
    const region = (name: string) => callouts.find(callout => callout.region === name);
    if (!region("Site")) continue;
    const named = region("Main") ? SITE_PARTS : [...SITE_PARTS, ...WITHOUT_MAIN];
    for (const name of named) {
      const callout = region(name);
      if (callout) (name === "Site" ? sites : parts).push({ name: `${superRegion} ${name}`, point: callout });
    }
  }
  const spawns = (["Attacker", "Defender"] as const).flatMap(side => {
    const spawn = bySuperRegion.get(`${side} Side`)?.find(callout => callout.region === "Spawn");
    return spawn ? [{ name: `${side} Spawn`, point: spawn }] : [];
  });
  const mid = bySuperRegion.get("Mid") ?? [];
  const middle = mid.length ? { x: mean(mid.map(c => c.x)), y: mean(mid.map(c => c.y)) } : null;
  const centre = middle && mid.reduce((best, callout) =>
    Math.hypot(callout.x - middle.x, callout.y - middle.y) < Math.hypot(best.x - middle.x, best.y - middle.y) ? callout : best);
  const own = (OWN_NAMES[map.name] ?? []).flatMap(name => {
    const callout = mid.find(c => c.region === name);
    return callout ? [{ name, point: callout }] : [];
  });
  return [...sites, ...spawns, ...(centre ? [{ name: "Mid", point: centre }] : []), ...parts, ...own];
}

/** The places named on the map for the coach's choice: the sites, the main areas, or every callout after those. */
export function namedAreas(map: Pick<MapInfo, "name" | "callouts">, callouts: Callouts): MainArea[] {
  if (callouts === "off") return [];
  const main = mainAreas(map);
  if (callouts === "sites") return main.filter(area => area.name.endsWith(" Site"));
  if (callouts === "main") return main;
  const placed = new Set(main.map(({ point }) => `${point.x},${point.y}`));
  return [...main, ...map.callouts.filter(({ x, y }) => !placed.has(`${x},${y}`))
    .map(callout => ({ name: calloutDisplayName(callout), point: callout }))];
}
