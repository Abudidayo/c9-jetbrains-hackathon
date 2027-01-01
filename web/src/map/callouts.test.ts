import { expect, it } from "vitest";
import type { Callouts } from "./appearance";
import { mainAreas, namedAreas } from "./callouts";
import { getMapByName } from "./catalog";

const names = (map: string) => mainAreas(getMapByName(map)!).map(area => area.name);

it("names the sites first, then the spawns and Mid, then the ways in", () => {
  expect(names("Ascent")).toEqual([
    "A Site", "B Site", "Attacker Spawn", "Defender Spawn", "Mid", "A Main", "A Lobby", "B Main", "B Lobby", "Market",
  ]);
});

it("names a site's Long and Short when it has no Main, and leaves out Mid on a map without one", () => {
  expect(names("Bind")).toEqual([
    "A Site", "B Site", "Attacker Spawn", "Defender Spawn", "A Lobby", "A Short", "B Long", "B Short",
  ]);
});

it("puts Mid on the Mid callout nearest the middle of them all", () => {
  const ascent = getMapByName("Ascent")!;
  const mid = mainAreas(ascent).find(area => area.name === "Mid")!;
  expect(ascent.callouts.find(c => c.superRegion === "Mid" && c.region === "Courtyard")).toBe(mid.point);
});

it("names the sites, the main areas or every callout, as the coach chose", () => {
  const map = getMapByName("Ascent")!;
  const names = (callouts: Callouts) => namedAreas(map, callouts).map(area => area.name);
  expect(names("off")).toEqual([]);
  expect(names("sites").sort()).toEqual(["A Site", "B Site"]);
  expect(names("main")).toEqual(mainAreas(map).map(area => area.name));
  expect(names("all").slice(0, names("main").length)).toEqual(names("main"));
  expect(names("all")).toHaveLength(map.callouts.length);
});
