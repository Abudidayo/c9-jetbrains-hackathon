import fixes from "./data/callout-fixes.json";
import type { MapInfo } from "./types";

/**
 * The public map data puts a few names off their rooms, and off the map. Each is moved to its room, unless the data
 * installed no longer has it at the wrong spot. The match service moves the same ones (`service/scouter/places.py`).
 */
export function withCalloutFixes(maps: MapInfo[]): MapInfo[] {
  return maps.map(map => {
    const own = fixes.filter(fix => fix.map === map.name);
    if (own.length === 0) return map;
    return {
      ...map,
      callouts: map.callouts.map(callout => {
        const fix = own.find(({ region, superRegion, from }) => region === callout.region
          && superRegion === callout.superRegion && from.x === callout.x && from.y === callout.y);
        return fix ? { ...callout, ...fix.to } : callout;
      }),
    };
  });
}
