import { describe, expect, it } from "vitest";
import { distanceToSegment } from "./itemGeometry";
import { flattenPoints, roundCoord, simplifyPolyline, simplifyStroke } from "./simplify";

const wave = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i * 10, y: Math.sin(i / 8) * 400 }));

/** The largest distance from any original point to the simplified polyline. */
function maxDeviation(original: { x: number; y: number }[], simplified: { x: number; y: number }[]): number {
  return Math.max(
    ...original.map((p) =>
      Math.min(...simplified.slice(1).map((q, i) => distanceToSegment(p, simplified[i]!, q))),
    ),
  );
}

describe("simplifyPolyline", () => {
  it("collapses collinear points to the two ends", () => {
    const line = Array.from({ length: 200 }, (_, i) => ({ x: i, y: i * 2 }));
    expect(simplifyPolyline(line, 0.5)).toEqual([line[0], line[199]]);
  });

  it("keeps every point of a path that turns by more than the tolerance, and the ends", () => {
    const zigzag = [
      { x: 0, y: 0 },
      { x: 10, y: 50 },
      { x: 20, y: 0 },
      { x: 30, y: 50 },
    ];
    expect(simplifyPolyline(zigzag, 5)).toEqual(zigzag);
  });

  it("stays within the tolerance of the original", () => {
    const path = wave(400);
    for (const tolerance of [2, 8, 30]) {
      const simplified = simplifyPolyline(path, tolerance);
      expect(simplified.length).toBeLessThan(path.length);
      expect(maxDeviation(path, simplified)).toBeLessThanOrEqual(tolerance + 1e-9);
    }
  });

  it("handles one or two points, and a stroke at the raw-point limit", () => {
    expect(simplifyPolyline([{ x: 1, y: 1 }], 1)).toEqual([{ x: 1, y: 1 }]);
    const huge = Array.from({ length: 4000 }, (_, i) => ({ x: i, y: (i % 2) * 3 }));
    expect(simplifyPolyline(huge, 0.5).length).toBeGreaterThan(2);
  });
});

describe("simplifyStroke", () => {
  it("never returns more than the cap, and keeps both ends", () => {
    const path = wave(3000);
    const result = simplifyStroke(path, 0.01, 400);
    expect(result.length).toBeLessThanOrEqual(400);
    expect(result[0]).toEqual(path[0]);
    expect(result[result.length - 1]).toEqual(path[path.length - 1]);
  });

  it("samples evenly when no tolerance gets under the cap", () => {
    const noise = Array.from({ length: 2000 }, (_, i) => ({ x: i, y: i % 2 === 0 ? 0 : 1_000_000 }));
    const result = simplifyStroke(noise, 0.001, 100);
    expect(result).toHaveLength(100);
    expect(result[0]).toEqual(noise[0]);
    expect(result[99]).toEqual(noise[1999]);
  });
});

describe("helpers", () => {
  it("flattens to x, y pairs and rounds to a tenth", () => {
    expect(
      flattenPoints([
        { x: 1, y: 2 },
        { x: 3, y: 4 },
      ]),
    ).toEqual([1, 2, 3, 4]);
    expect(roundCoord(5322.04)).toBe(5322);
    expect(roundCoord(-4710.26)).toBe(-4710.3);
  });
});
