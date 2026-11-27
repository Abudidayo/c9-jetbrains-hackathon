import { describe, expect, it } from "vitest";
import { calloutPriority, pickVisibleLabels, type LabelBox } from "./calloutLabels";

const box = (index: number, x: number, y: number, priority = 2, width = 60, height = 20): LabelBox => ({
  index,
  x,
  y,
  width,
  height,
  priority,
});
const view = { width: 800, height: 600 };

describe("pickVisibleLabels", () => {
  it("shows labels that do not touch", () => {
    expect(pickVisibleLabels([box(0, 10, 10), box(1, 200, 10)], view)).toEqual(new Set([0, 1]));
  });

  it("drops the less important of two overlapping labels", () => {
    expect(pickVisibleLabels([box(0, 10, 10, 3), box(1, 30, 12, 0)], view)).toEqual(new Set([1]));
  });

  it("breaks ties by order", () => {
    expect(pickVisibleLabels([box(0, 10, 10), box(1, 30, 12)], view)).toEqual(new Set([0]));
  });

  it("drops labels fully off screen and keeps partly visible ones", () => {
    const picked = pickVisibleLabels(
      [box(0, -200, 10), box(1, -30, 10), box(2, 790, 590), box(3, 900, 10)],
      view,
    );
    expect(picked).toEqual(new Set([1, 2]));
  });

  it("keeps a gap between neighbours", () => {
    expect(pickVisibleLabels([box(0, 0, 0), box(1, 62, 0)], view, 4)).toEqual(new Set([0]));
    expect(pickVisibleLabels([box(0, 0, 0), box(1, 66, 0)], view, 4)).toEqual(new Set([0, 1]));
  });
});

describe("calloutPriority", () => {
  it("ranks sites before mid before others before spawns", () => {
    const site = calloutPriority({ superRegion: "A", region: "Site" });
    const mid = calloutPriority({ superRegion: "Mid", region: "Top" });
    const other = calloutPriority({ superRegion: "B", region: "Boat House" }); // B is a site super region
    const spawn = calloutPriority({ superRegion: "Attacker Side", region: "Spawn" });
    expect(site).toBeLessThan(mid + 0.0001);
    expect(spawn).toBeGreaterThan(other);
    expect(calloutPriority({ superRegion: "Defender Side", region: "Spawn" })).toBe(spawn);
  });
});
