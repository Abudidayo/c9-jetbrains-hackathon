import { beforeEach, describe, expect, it } from "vitest";
import type { Drawing } from "@/contract/board-doc";
import { getBoardProjection } from "./projection";
import {
  drawingBounds,
  itemContainsScreenPoint,
  itemIntersectsScreenRect,
  segmentIntersectsRect,
  topItemAtScreenPoint,
  translateItem,
  unionWithPoints,
} from "./itemGeometry";
import { drawing, note, resetBoard, screenOf, token } from "./testUtils";

describe("translateItem", () => {
  it("moves a token and a note by their anchor", () => {
    expect(translateItem(token("t", 100, -200), 5, 7)).toMatchObject({ x: 105, y: -193 });
    expect(translateItem(note("n", 100, -200), -5, 7)).toMatchObject({ x: 95, y: -193 });
  });

  it("moves every point of a drawing, keeping its pairs", () => {
    const moved = translateItem(drawing("d", "freehand", [0, 0, 10, 20, 30, 5]), 100, -50);
    expect(moved.points).toEqual([100, -50, 110, -30, 130, -45]);
  });

  it("works for each drawing shape, and returns a new item without changing the old one", () => {
    for (const shape of ["arrow", "line", "rect", "circle"] as const) {
      const original = drawing("d", shape, [1, 2, 3, 4]);
      const moved = translateItem(original, 10, 20);
      expect(moved).not.toBe(original);
      expect(moved.points).toEqual([11, 22, 13, 24]);
      expect(original.points).toEqual([1, 2, 3, 4]);
      expect(moved).toMatchObject({ id: "d", shape, color: "#FF4655", width: 5 });
    }
  });

  it("keeps everything else about the item (pin, text, type)", () => {
    const pinned = { ...note("n", 0, 0, "Smoke"), pin: { round: 1, t_ms: 1000, window_ms: 500 } };
    expect(translateItem(pinned, 1, 1)).toMatchObject({
      text: "Smoke",
      pin: { round: 1, t_ms: 1000, window_ms: 500 },
    });
  });
});

describe("hit testing and bounds, in screen space", () => {
  beforeEach(() => resetBoard(90));

  const space = () => {
    const projection = getBoardProjection()!;
    return { project: projection.toScreen, scale: projection.scale };
  };

  it("picks a thin line within a generous distance and no further", () => {
    const line = drawing("d", "line", [5000, -5000, 6000, -6000]);
    const a = screenOf({ x: 5000, y: -5000 });
    const b = screenOf({ x: 6000, y: -6000 });
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    expect(itemContainsScreenPoint(line, middle, space())).toBe(true);
    // Perpendicular distance of ~5 px is still a hit; 25 px is not.
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    const normal = { x: -dy / length, y: dx / length };
    expect(
      itemContainsScreenPoint(line, { x: middle.x + normal.x * 5, y: middle.y + normal.y * 5 }, space()),
    ).toBe(true);
    expect(
      itemContainsScreenPoint(line, { x: middle.x + normal.x * 25, y: middle.y + normal.y * 25 }, space()),
    ).toBe(false);
  });

  it("a rectangle and a circle are picked on their outline, not in the middle", () => {
    const rect = drawing("r", "rect", [5000, -5000, 7000, -7000]);
    const circle = drawing("c", "circle", [5000, -5000, 6000, -5000]);
    const inside = screenOf({ x: 6000, y: -6000 });
    expect(itemContainsScreenPoint(rect, inside, space())).toBe(false);
    expect(itemContainsScreenPoint(rect, screenOf({ x: 5000, y: -6000 }), space())).toBe(true);
    expect(itemContainsScreenPoint(circle, screenOf({ x: 5000, y: -5000 }), space())).toBe(false);
    expect(itemContainsScreenPoint(circle, screenOf({ x: 6000, y: -5000 }), space())).toBe(true);
    expect(
      itemContainsScreenPoint(
        circle,
        screenOf({ x: 5000 + 1000 * Math.cos(1), y: -5000 + 1000 * Math.sin(1) }),
        space(),
      ),
    ).toBe(true);
  });

  it("a note is its label rectangle, anchored at its top left", () => {
    const n = note("n", 5000, -5000, "Smoke");
    const at = screenOf(n);
    expect(itemContainsScreenPoint(n, { x: at.x + 10, y: at.y + 8 }, space())).toBe(true);
    expect(itemContainsScreenPoint(n, { x: at.x - 10, y: at.y - 10 }, space())).toBe(false);
  });

  it("a token is a disc around its centre", () => {
    const t = token("t", 5000, -5000);
    const at = screenOf(t);
    expect(itemContainsScreenPoint(t, { x: at.x + 8, y: at.y }, space())).toBe(true);
    expect(itemContainsScreenPoint(t, { x: at.x + 40, y: at.y }, space())).toBe(false);
  });

  it("the topmost item wins", () => {
    const below = drawing("below", "line", [5000, -5000, 6000, -5000]);
    const above = drawing("above", "line", [5500, -4000, 5500, -6000]);
    const crossing = screenOf({ x: 5500, y: -5000 });
    expect(topItemAtScreenPoint([below, above], crossing, space())?.id).toBe("above");
    expect(topItemAtScreenPoint([above, below], crossing, space())?.id).toBe("below");
    expect(topItemAtScreenPoint([below, above], { x: 5, y: 5 }, space())).toBeUndefined();
  });

  it("rectangle tests touch what they overlap, including a thin line crossing the middle", () => {
    const line = drawing("d", "line", [5000, -5000, 7000, -5000]);
    const centre = screenOf({ x: 6000, y: -5000 });
    const rect = { x: centre.x - 10, y: centre.y - 40, width: 20, height: 80 };
    expect(itemIntersectsScreenRect(line, rect, space())).toBe(true);
    expect(
      itemIntersectsScreenRect(line, { x: centre.x - 10, y: centre.y + 60, width: 20, height: 30 }, space()),
    ).toBe(false);
    // A marquee wholly inside a rectangle drawing does not select it (only its outline counts).
    const big = drawing("big", "rect", [4000, -4000, 9000, -9000]);
    const middle = screenOf({ x: 6500, y: -6500 });
    expect(
      itemIntersectsScreenRect(big, { x: middle.x - 5, y: middle.y - 5, width: 10, height: 10 }, space()),
    ).toBe(false);
  });

  it("drawing bounds follow the outline in any projection", () => {
    const circle = drawing("c", "circle", [5000, -5000, 6000, -5000]);
    const bounds = drawingBounds(circle, screenOf);
    const rightEdge = screenOf({ x: 6000, y: -5000 });
    const leftEdge = screenOf({ x: 4000, y: -5000 });
    expect(bounds.x + bounds.width).toBeGreaterThanOrEqual(Math.max(rightEdge.x, leftEdge.x) - 1e-6);
    expect(unionWithPoints({ x: 0, y: 0, width: 10, height: 10 }, [{ x: 20, y: -5 }])).toEqual({
      x: 0,
      y: -5,
      width: 20,
      height: 15,
    });
  });

  it("segmentIntersectsRect handles crossings with no end inside", () => {
    const rect = { x: 0, y: 0, width: 10, height: 10 };
    expect(segmentIntersectsRect({ x: -5, y: 5 }, { x: 15, y: 5 }, rect)).toBe(true);
    expect(segmentIntersectsRect({ x: -5, y: -5 }, { x: 15, y: -5 }, rect)).toBe(false);
    expect(segmentIntersectsRect({ x: -5, y: 12 }, { x: 12, y: -5 }, rect)).toBe(true);
  });
});

describe("circle polygon", () => {
  it("is closed and centred", () => {
    resetBoard(0);
    const c: Drawing = drawing("c", "circle", [5000, -5000, 6000, -5000]);
    const bounds = drawingBounds(c, screenOf);
    const centre = screenOf({ x: 5000, y: -5000 });
    expect(bounds.x + bounds.width / 2).toBeCloseTo(centre.x, 3);
    expect(bounds.y + bounds.height / 2).toBeCloseTo(centre.y, 3);
  });
});
