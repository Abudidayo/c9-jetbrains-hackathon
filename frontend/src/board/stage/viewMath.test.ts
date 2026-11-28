import { describe, expect, it } from "vitest";
import type { Rotation } from "@/maps";
import {
  FIT_CHROME_INSET,
  MAP_SIZE,
  clampView,
  fitScale,
  fitView,
  localToScreen,
  mapExtent,
  panView,
  rotateVector,
  rotateView,
  screenToLocal,
  zoomLimits,
  zoomPercent,
  zoomView,
  type Point,
  type Size,
  type ViewTransform,
} from "./viewMath";

const ROTATIONS: Rotation[] = [0, 90, 180, 270];
const viewport: Size = { width: 900, height: 600 };

const close = (a: Point, b: Point, digits = 6) => {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
};

describe("rotateVector", () => {
  it("rotates clockwise on a y-down screen, exactly", () => {
    expect(rotateVector({ x: 1, y: 0 }, 90)).toEqual({ x: 0, y: 1 });
    expect(rotateVector({ x: 1, y: 0 }, 180)).toEqual({ x: -1, y: 0 });
    expect(rotateVector({ x: 1, y: 0 }, 270)).toEqual({ x: 0, y: -1 });
    expect(rotateVector({ x: 3, y: 4 }, -90)).toEqual(rotateVector({ x: 3, y: 4 }, 270));
  });
});

describe("fit", () => {
  it("fits the whole map inside the viewport and centres it", () => {
    const fit = fitView(viewport, 0);
    expect(fit.offset).toEqual({ x: 450, y: 300 });
    // The floating controls keep FIT_CHROME_INSET free above and below the map.
    const free = 600 - FIT_CHROME_INSET * 2;
    expect(mapExtent(fit)).toBeLessThan(free);
    expect(mapExtent(fit)).toBeGreaterThan(free * 0.85);
  });

  it("uses the whole height of a viewport too short to spare room for the controls", () => {
    const short = fitView({ width: 900, height: 300 }, 0);
    expect(mapExtent(short)).toBeGreaterThan(300 * 0.85);
    expect(mapExtent(short)).toBeLessThan(300);
  });

  it("is the same scale for every rotation (the map is square)", () => {
    const scales = ROTATIONS.map((r) => fitView(viewport, r).scale);
    expect(new Set(scales).size).toBe(1);
  });

  it("keeps the map's corners on screen", () => {
    for (const rotation of ROTATIONS) {
      const view = fitView(viewport, rotation);
      for (const corner of [
        { x: 0, y: 0 },
        { x: MAP_SIZE, y: 0 },
        { x: 0, y: MAP_SIZE },
        { x: MAP_SIZE, y: MAP_SIZE },
      ]) {
        const s = localToScreen(view, corner);
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x).toBeLessThanOrEqual(viewport.width);
        expect(s.y).toBeGreaterThanOrEqual(0);
        expect(s.y).toBeLessThanOrEqual(viewport.height);
      }
    }
  });

  it("copes with a tiny viewport", () => {
    expect(fitScale({ width: 10, height: 10 })).toBeGreaterThan(0);
    expect(fitScale({ width: 0, height: 0 })).toBe(1);
  });
});

describe("localToScreen / screenToLocal", () => {
  it.each(ROTATIONS)("round-trips at rotation %i", (rotation) => {
    for (const scale of [0.2, 0.45, 1, 3.7]) {
      const view: ViewTransform = { scale, offset: { x: 311.5, y: -40.25 }, rotation };
      for (const p of [
        { x: 0, y: 0 },
        { x: 512, y: 512 },
        { x: 1024, y: 17 },
        { x: -80, y: 1300 },
      ]) {
        close(screenToLocal(view, localToScreen(view, p)), p);
      }
    }
  });

  it("puts the map centre at the offset", () => {
    const view: ViewTransform = { scale: 0.7, offset: { x: 123, y: 456 }, rotation: 90 };
    close(localToScreen(view, { x: 512, y: 512 }), { x: 123, y: 456 });
  });

  it("turns the map clockwise: the top left corner of the map goes to the top right at 90", () => {
    const view = fitView({ width: 1000, height: 1000 }, 90);
    const corner = localToScreen(view, { x: 0, y: 0 });
    const centre = localToScreen(view, { x: 512, y: 512 });
    expect(corner.x).toBeGreaterThan(centre.x);
    expect(corner.y).toBeLessThan(centre.y);
  });
});

describe("zoomView", () => {
  const limits = zoomLimits(fitScale(viewport));

  it("keeps the point under the cursor fixed: the game point under the cursor before a zoom is under it after", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 200; i++) {
      const view: ViewTransform = {
        scale: limits.min * (1.2 + random() * 3),
        offset: { x: 300 + random() * 300, y: 200 + random() * 200 },
        rotation: ROTATIONS[Math.floor(random() * 4)] ?? 0,
      };
      const anchor = { x: random() * viewport.width, y: random() * viewport.height };
      const factor = 0.9 + random() * 0.2;
      const next = zoomView(view, factor, anchor, limits, viewport);
      close(screenToLocal(next, anchor), screenToLocal(view, anchor), 5);
    }
  });

  it("stops at the zoom limits", () => {
    const view = fitView(viewport, 0);
    const far = zoomView(view, 1e6, { x: 450, y: 300 }, limits, viewport);
    expect(far.scale).toBe(limits.max);
    const near = zoomView(view, 1e-6, { x: 450, y: 300 }, limits, viewport);
    expect(near.scale).toBe(limits.min);
  });

  it("reads 100 % at fit", () => {
    const fit = fitScale(viewport);
    expect(zoomPercent({ scale: fit }, fit)).toBe(100);
    expect(zoomPercent({ scale: fit * 2.5 }, fit)).toBe(250);
  });
});

describe("clampView / panView", () => {
  it("never lets the map leave the viewport entirely", () => {
    const view = fitView(viewport, 0);
    const far = panView(view, 1e6, -1e6, viewport);
    const centre = far.offset;
    const half = mapExtent(far) / 2;
    expect(centre.x - half).toBeLessThan(viewport.width);
    expect(centre.y + half).toBeGreaterThan(0);
    // At least some pixels of the map are still inside.
    expect(Math.min(viewport.width, centre.x + half) - Math.max(0, centre.x - half)).toBeGreaterThan(50);
  });

  it("leaves a view that is fine alone (same object)", () => {
    const view = fitView(viewport, 0);
    expect(clampView(view, viewport)).toBe(view);
  });

  it("pans by the given amount when nothing clamps", () => {
    const view = fitView(viewport, 0);
    expect(panView(view, 12, -7, viewport).offset).toEqual({ x: 462, y: 293 });
  });
});

describe("rotateView", () => {
  it("keeps the point at the anchor where it is", () => {
    const view: ViewTransform = { scale: 0.9, offset: { x: 400, y: 330 }, rotation: 0 };
    const anchor = { x: 450, y: 300 };
    const before = screenToLocal(view, anchor);
    for (const rotation of ROTATIONS) {
      const turned = rotateView(view, rotation, anchor, viewport);
      expect(turned.rotation).toBe(rotation);
      close(screenToLocal(turned, anchor), before);
    }
  });
});
