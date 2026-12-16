import { expect, it } from "vitest";
import { mainAreas } from "./callouts";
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
