import { describe, expect, it, vi } from "vitest";
import { registeredLayers, sortLayers } from "./layerRegistry";
import { LAYER_ORDER, type BoardLayerDefinition } from "./layerTypes";

const layer = (id: string, order: number): BoardLayerDefinition => ({ id, order, Component: () => null });

describe("layer registry", () => {
  it("discovers the map and callout layers through *.layer.tsx, map below callouts", () => {
    const ids = registeredLayers.map((l) => l.id);
    expect(ids).toContain("map");
    expect(ids).toContain("callouts");
    expect(ids.indexOf("map")).toBeLessThan(ids.indexOf("callouts"));
    expect(registeredLayers.find((l) => l.id === "map")?.order).toBe(LAYER_ORDER.map);
    expect(registeredLayers.find((l) => l.id === "callouts")?.order).toBe(LAYER_ORDER.callouts);
  });

  it("orders by `order`, then id", () => {
    const sorted = sortLayers([
      layer("overlays", LAYER_ORDER.overlays),
      layer("tokens", LAYER_ORDER.tokens),
      layer("b", 150),
      layer("a", 150),
      layer("map", LAYER_ORDER.map),
    ]);
    expect(sorted.map((l) => l.id)).toEqual(["map", "a", "b", "tokens", "overlays"]);
  });

  it("keeps the first of two layers with the same id and says so", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sorted = sortLayers([layer("x", 300), layer("x", 100)]);
    expect(sorted.map((l) => l.order)).toEqual([300]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("reserves the documented slots", () => {
    expect(LAYER_ORDER).toEqual({
      map: 100,
      callouts: 200,
      playback: 300,
      tokens: 400,
      drawings: 500,
      notes: 600,
      overlays: 900,
    });
  });
});
