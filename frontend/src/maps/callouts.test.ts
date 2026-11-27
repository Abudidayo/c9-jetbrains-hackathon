import { describe, expect, it } from "vitest";
import {
  calloutDisplayName,
  getMapById,
  getSchematic,
  listMaps,
  nearestCallout,
  normalizedToGame,
} from "./index";
import type { MapInfo } from "./index";

const ascent = (): MapInfo => {
  const map = getMapById("7eaecc1b-4337-bbf6-6ab9-04b8f06b3319");
  if (!map) throw new Error("Ascent missing");
  return map;
};

describe("calloutDisplayName", () => {
  it("joins the super region and the region", () => {
    expect(calloutDisplayName({ superRegion: "A", region: "Main" })).toBe("A Main");
    expect(calloutDisplayName({ superRegion: "Attacker Side", region: "Spawn" })).toBe("Attacker Side Spawn");
  });

  it("does not repeat a shared name or print an empty part", () => {
    expect(calloutDisplayName({ superRegion: "Mid", region: "Mid" })).toBe("Mid");
    expect(calloutDisplayName({ superRegion: "", region: "Main" })).toBe("Main");
    expect(calloutDisplayName({ superRegion: "A", region: "" })).toBe("A");
  });

  it("names every callout of every map", () => {
    for (const map of listMaps()) {
      for (const callout of map.callouts) expect(calloutDisplayName(callout).trim(), map.name).not.toBe("");
    }
  });
});

describe("nearestCallout", () => {
  it("finds a callout when standing on it, at distance 0", () => {
    const map = ascent();
    for (const callout of map.callouts) {
      const nearest = nearestCallout(map, callout);
      expect(nearest?.distance).toBe(0);
      expect(nearest && calloutDisplayName(nearest.callout)).toBe(calloutDisplayName(callout));
    }
  });

  it("finds the closest one and reports the distance in game units", () => {
    const map = ascent();
    const aMain = map.callouts.find((c) => calloutDisplayName(c) === "A Main");
    if (!aMain) throw new Error("A Main missing");
    const nearest = nearestCallout(map, { x: aMain.x + 30, y: aMain.y - 40 });
    expect(nearest && calloutDisplayName(nearest.callout)).toBe("A Main");
    expect(nearest?.distance).toBeCloseTo(50, 9);
  });

  it("is undefined for a map without callouts", () => {
    expect(nearestCallout({ ...ascent(), callouts: [] }, { x: 0, y: 0 })).toBeUndefined();
  });
});

describe("getSchematic", () => {
  it("labels one point per callout and boxes them in game coordinates", () => {
    for (const map of listMaps()) {
      const schematic = getSchematic(map);
      expect(schematic, map.name).toBeDefined();
      if (!schematic) continue;
      expect(schematic.mapId).toBe(map.id);
      expect(schematic.points).toHaveLength(map.callouts.length);
      for (const point of schematic.points) {
        expect(point.label.trim()).not.toBe("");
        expect(point.x).toBeGreaterThanOrEqual(schematic.bounds.minX);
        expect(point.x).toBeLessThanOrEqual(schematic.bounds.maxX);
        expect(point.y).toBeGreaterThanOrEqual(schematic.bounds.minY);
        expect(point.y).toBeLessThanOrEqual(schematic.bounds.maxY);
        expect(point.nx).toBeGreaterThanOrEqual(0);
        expect(point.nx).toBeLessThanOrEqual(1);
        expect(point.ny).toBeGreaterThanOrEqual(0);
        expect(point.ny).toBeLessThanOrEqual(1);
      }
    }
  });

  it("gives a frame that contains the callout box and matches the image corners", () => {
    const map = ascent();
    const schematic = getSchematic(map);
    if (!schematic) throw new Error("no schematic");
    const { bounds, frame } = schematic;
    expect(frame.minX).toBeLessThan(bounds.minX);
    expect(frame.maxX).toBeGreaterThan(bounds.maxX);
    expect(frame.minY).toBeLessThan(bounds.minY);
    expect(frame.maxY).toBeGreaterThan(bounds.maxY);
    const corner = normalizedToGame(map, { nx: 1, ny: 1 });
    expect(frame.minX).toBeCloseTo(Math.min(corner.x, normalizedToGame(map, { nx: 0, ny: 0 }).x), 6);
    expect(frame.maxY).toBeCloseTo(Math.max(corner.y, normalizedToGame(map, { nx: 0, ny: 0 }).y), 6);
  });

  it("is undefined for a map without callouts and uses nothing but the callouts", () => {
    expect(getSchematic({ ...ascent(), callouts: [] })).toBeUndefined();
    const schematic = getSchematic(ascent());
    expect(JSON.stringify(schematic)).not.toMatch(/https?:|\.png/);
  });
});
