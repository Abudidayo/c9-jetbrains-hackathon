import { expect, it } from "vitest";
import { calloutDisplayName } from "./callouts";
import { withCalloutFixes } from "./calloutFixes";
import { getMapByName } from "./catalog";
import fixes from "./data/callout-fixes.json";
import snapshot from "./data/map-metadata.json";

it("puts the names the public data has off the map in their rooms", () => {
  expect(fixes.length).toBeGreaterThan(0);
  for (const fix of fixes) {
    const name = calloutDisplayName(fix);
    const wrong = snapshot.maps.find(map => map.name === fix.map)?.callouts.find(c => calloutDisplayName(c) === name);
    expect(wrong, `${fix.map}, ${name} in the public data`).toMatchObject(fix.from);
    expect(getMapByName(fix.map)?.callouts.find(c => calloutDisplayName(c) === name), `${fix.map}, ${name}`).toMatchObject(fix.to);
  }
});

it("leaves every other name, and a name the source has since corrected, where they are", () => {
  const spawnAt = (x: number, y: number) => [{
    ...snapshot.maps.find(map => map.name === "Summit")!,
    callouts: [{ region: "Spawn", superRegion: "Attacker Side", x, y }, { region: "Site", superRegion: "A", x: 1100, y: -100 }],
  }];
  const places = (x: number, y: number) => withCalloutFixes(spawnAt(x, y))[0].callouts.map(c => [c.x, c.y]);
  expect(places(1100, -100)).toEqual([[1100, 5900], [1100, -100]]);
  expect(places(1200, 6000)).toEqual([[1200, 6000], [1100, -100]]);
});
