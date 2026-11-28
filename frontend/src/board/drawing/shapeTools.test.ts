import { beforeEach, describe, expect, it } from "vitest";
import type { Drawing } from "@/contract/board-doc";
import type { ToolDefinition } from "@/shell/ToolRail/toolRegistry";
import { useAppStore } from "@/store";
import arrowTool from "./arrow.tool";
import circleTool from "./circle.tool";
import { useDrawingStore } from "./drawingStore";
import lineTool from "./line.tool";
import penTool from "./pen.tool";
import rectTool from "./rect.tool";
import { constrainEnd, FREEHAND_MAX_POINTS } from "./shapeTool";
import {
  addItems,
  drawings,
  expectValidBoard,
  items,
  note,
  pointerAt,
  resetBoard,
  screenOf,
  token,
  undoSteps,
} from "./testUtils";

beforeEach(() => resetBoard(0));

/** Presses at `from`, moves through the given points, releases at the last one. */
function stroke(
  tool: ToolDefinition,
  from: { x: number; y: number },
  ...through: { x: number; y: number }[]
) {
  tool.onPointerDown?.(pointerAt(from));
  for (const point of through.slice(0, -1)) tool.onPointerMove?.(pointerAt(point));
  const last = through[through.length - 1]!;
  tool.onPointerMove?.(pointerAt(last));
  tool.onPointerUp?.(pointerAt(last, { buttons: 0 }));
}

const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key }));

describe("the shape tools", () => {
  const cases: [string, ToolDefinition, Drawing["shape"], string][] = [
    ["arrow", arrowTool, "arrow", "a"],
    ["line", lineTool, "line", "l"],
    ["pen", penTool, "freehand", "p"],
    ["rectangle", rectTool, "rect", "r"],
    ["circle", circleTool, "circle", "c"],
  ];

  it.each(cases)(
    "%s: has a one-letter shortcut and a crosshair cursor, and does not pan",
    (_, tool, _shape, key) => {
      expect(tool.shortcut).toBe(key);
      expect(tool.cursor).toBe("crosshair");
      expect(tool.allowsPan).toBeFalsy();
    },
  );

  it.each(cases)("%s: a drag makes one schema-valid drawing and one undo step", (_, tool, shape) => {
    const start = { x: 200, y: 200 };
    stroke(tool, start, { x: 260, y: 230 }, { x: 330, y: 280 });
    expect(drawings()).toHaveLength(1);
    const drawing = drawings()[0]!;
    expect(drawing.shape).toBe(shape);
    expect(drawing.color).toBe("#FF4655");
    expect(drawing.width).toBe(5);
    expect(drawing.pin).toBeNull();
    expectValidBoard();
    expect(undoSteps()).toBe(1);
    // The first point is where the press was.
    const first = pointerAt(start).game;
    expect(drawing.points[0]).toBeCloseTo(first.x, 0);
    expect(drawing.points[1]).toBeCloseTo(first.y, 0);
    const end = pointerAt({ x: 330, y: 280 }).game;
    expect(drawing.points[drawing.points.length - 2]).toBeCloseTo(end.x, 0);
    expect(drawing.points[drawing.points.length - 1]).toBeCloseTo(end.y, 0);
    useAppStore.getState().undoBoard();
    expect(items()).toHaveLength(0);
  });

  it.each(cases)("%s: uses the colour and width chosen in the style bar", (_, tool) => {
    useDrawingStore.getState().setColor("#2EC5FF");
    useDrawingStore.getState().setWidth(9);
    stroke(tool, { x: 200, y: 200 }, { x: 300, y: 260 });
    expect(drawings()[0]).toMatchObject({ color: "#2EC5FF", width: 9 });
  });

  it.each(cases)("%s: a click without a drag creates nothing and leaves no undo step", (_, tool) => {
    tool.onPointerDown?.(pointerAt({ x: 300, y: 300 }));
    // The item exists while the press is down (it is created on pointer-down)...
    expect(drawings()).toHaveLength(1);
    tool.onPointerUp?.(pointerAt({ x: 300, y: 300 }, { buttons: 0 }));
    // ...and is gone when it turns out to be a click.
    expect(items()).toHaveLength(0);
    expect(undoSteps()).toBe(0);
    expect(useAppStore.getState().boardGestureBase).toBeNull();
  });

  it("a wobble inside the click threshold is still a click", () => {
    arrowTool.onPointerDown?.(pointerAt({ x: 300, y: 300 }));
    arrowTool.onPointerMove?.(pointerAt({ x: 302, y: 301 }));
    arrowTool.onPointerUp?.(pointerAt({ x: 301, y: 301 }, { buttons: 0 }));
    expect(items()).toHaveLength(0);
    expect(undoSteps()).toBe(0);
  });

  it("the stroke is live while dragging and is one undo step however long it is", () => {
    arrowTool.onPointerDown?.(pointerAt({ x: 200, y: 200 }));
    for (let i = 1; i <= 30; i++) arrowTool.onPointerMove?.(pointerAt({ x: 200 + i * 5, y: 200 + i * 2 }));
    expect(drawings()).toHaveLength(1);
    expect(undoSteps()).toBe(0);
    arrowTool.onPointerUp?.(pointerAt({ x: 350, y: 260 }, { buttons: 0 }));
    expect(undoSteps()).toBe(1);
  });

  it("Escape cancels the stroke in progress and the release that follows does nothing", () => {
    rectTool.onPointerDown?.(pointerAt({ x: 200, y: 200 }));
    rectTool.onPointerMove?.(pointerAt({ x: 300, y: 300 }));
    expect(drawings()).toHaveLength(1);
    press("Escape");
    expect(items()).toHaveLength(0);
    rectTool.onPointerMove?.(pointerAt({ x: 320, y: 320 }));
    rectTool.onPointerUp?.(pointerAt({ x: 320, y: 320 }, { buttons: 0 }));
    expect(items()).toHaveLength(0);
    expect(undoSteps()).toBe(0);
    expect(useAppStore.getState().boardGestureBase).toBeNull();
  });

  it("a cancelled press (second finger, browser took the pointer) removes the stroke cleanly", () => {
    circleTool.onPointerDown?.(pointerAt({ x: 200, y: 200 }));
    circleTool.onPointerMove?.(pointerAt({ x: 300, y: 300 }));
    circleTool.onPointerCancel?.(pointerAt({ x: 300, y: 300 }, { buttons: 0 }));
    expect(items()).toHaveLength(0);
    expect(undoSteps()).toBe(0);
    expect(useAppStore.getState().boardGestureBase).toBeNull();
  });

  it("ignores the Escape key once the stroke is done", () => {
    lineTool.onPointerDown?.(pointerAt({ x: 200, y: 200 }));
    lineTool.onPointerMove?.(pointerAt({ x: 300, y: 300 }));
    lineTool.onPointerUp?.(pointerAt({ x: 300, y: 300 }, { buttons: 0 }));
    press("Escape");
    expect(drawings()).toHaveLength(1);
  });

  it("does not touch the other items, and the whole mixed history undoes in order", () => {
    addItems(token("t", 5000, -5000), note("n", 4000, -4000));
    stroke(arrowTool, { x: 200, y: 200 }, { x: 300, y: 300 });
    stroke(lineTool, { x: 250, y: 250 }, { x: 400, y: 300 });
    expect(items().map((item) => item.kind)).toEqual(["token", "note", "drawing", "drawing"]);
    expectValidBoard();
    useAppStore.getState().undoBoard();
    expect(items().map((item) => item.kind)).toEqual(["token", "note", "drawing"]);
    useAppStore.getState().undoBoard();
    expect(items().map((item) => item.kind)).toEqual(["token", "note"]);
    useAppStore.getState().redoBoard();
    expect(items().map((item) => item.kind)).toEqual(["token", "note", "drawing"]);
  });

  it("ignores moves with no button down (hovering) while a stroke is in progress", () => {
    arrowTool.onPointerDown?.(pointerAt({ x: 200, y: 200 }));
    arrowTool.onPointerMove?.(pointerAt({ x: 300, y: 300 }, { buttons: 0 }));
    arrowTool.onPointerUp?.(pointerAt({ x: 300, y: 300 }, { buttons: 0 }));
    expect(items()).toHaveLength(0);
  });
});

describe("Shift constraints", () => {
  const angleOf = (d: Drawing) => {
    const dx = d.points[2] - d.points[0];
    const dy = d.points[3] - d.points[1];
    return { dx, dy, length: Math.hypot(dx, dy) };
  };

  it.each([
    ["towards the first axis", { x: 400, y: 215 }],
    ["almost diagonal", { x: 330, y: 310 }],
    ["steep", { x: 215, y: 400 }],
    ["up and left", { x: 90, y: 110 }],
  ])("a line or arrow drawn %s snaps to a multiple of 45 degrees and keeps its length", (_, end) => {
    for (const tool of [lineTool, arrowTool]) {
      resetBoard(0);
      tool.onPointerDown?.(pointerAt({ x: 200, y: 200 }));
      tool.onPointerMove?.(pointerAt(end, { shiftKey: true }));
      tool.onPointerUp?.(pointerAt(end, { shiftKey: true, buttons: 0 }));
      const { dx, dy, length } = angleOf(drawings()[0]!);
      const raw = pointerAt(end).game;
      const start = pointerAt({ x: 200, y: 200 }).game;
      expect(length).toBeCloseTo(Math.hypot(raw.x - start.x, raw.y - start.y), 0);
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      expect(Math.abs(angle / 45 - Math.round(angle / 45))).toBeLessThan(0.01);
    }
  });

  it("without Shift the line follows the pointer", () => {
    lineTool.onPointerDown?.(pointerAt({ x: 200, y: 200 }));
    lineTool.onPointerMove?.(pointerAt({ x: 400, y: 230 }));
    lineTool.onPointerUp?.(pointerAt({ x: 400, y: 230 }, { buttons: 0 }));
    const end = pointerAt({ x: 400, y: 230 }).game;
    expect(drawings()[0]!.points[2]).toBeCloseTo(end.x, 0);
    expect(drawings()[0]!.points[3]).toBeCloseTo(end.y, 0);
  });

  it("a rectangle with Shift is a square (in game units and so on screen)", () => {
    rectTool.onPointerDown?.(pointerAt({ x: 200, y: 200 }));
    rectTool.onPointerMove?.(pointerAt({ x: 380, y: 290 }, { shiftKey: true }));
    rectTool.onPointerUp?.(pointerAt({ x: 380, y: 290 }, { shiftKey: true, buttons: 0 }));
    const { dx, dy } = angleOf(drawings()[0]!);
    // Game coordinates are stored to 0.1 of a unit, so the two sides can differ by one rounding step.
    expect(Math.abs(Math.abs(dx) - Math.abs(dy))).toBeLessThan(0.11);
    // Screen: the two corners are as far apart horizontally as vertically.
    const a = screenOf({ x: drawings()[0]!.points[0], y: drawings()[0]!.points[1] });
    const b = screenOf({ x: drawings()[0]!.points[2], y: drawings()[0]!.points[3] });
    expect(Math.abs(b.x - a.x)).toBeCloseTo(Math.abs(b.y - a.y), 0);
  });

  it("constrainEnd leaves circles and freehand alone", () => {
    const end = { x: 12, y: 7 };
    expect(constrainEnd("circle", { x: 0, y: 0 }, end)).toBe(end);
    expect(constrainEnd("freehand", { x: 0, y: 0 }, end)).toBe(end);
  });

  it("constrainEnd squares a rectangle towards the pointer's quadrant", () => {
    expect(constrainEnd("rect", { x: 0, y: 0 }, { x: -30, y: 10 })).toEqual({ x: -30, y: 30 });
    expect(constrainEnd("rect", { x: 0, y: 0 }, { x: 4, y: -9 })).toEqual({ x: 9, y: -9 });
  });
});

describe("the freehand pen", () => {
  it("stores a compact stroke: a straight drag of many pixels is two points", () => {
    penTool.onPointerDown?.(pointerAt({ x: 200, y: 300 }));
    for (let x = 202; x <= 500; x += 2) penTool.onPointerMove?.(pointerAt({ x, y: 300 }));
    penTool.onPointerUp?.(pointerAt({ x: 500, y: 300 }, { buttons: 0 }));
    expect(drawings()[0]!.points.length).toBe(4);
  });

  it("keeps the shape of a curve within about a pixel, with far fewer points than the pointer produced", () => {
    const sampled: { x: number; y: number }[] = [];
    penTool.onPointerDown?.(pointerAt({ x: 200, y: 300 }));
    for (let i = 1; i <= 400; i++) {
      const point = { x: 200 + i, y: 300 + Math.sin(i / 25) * 80 };
      sampled.push(point);
      penTool.onPointerMove?.(pointerAt(point));
    }
    penTool.onPointerUp?.(pointerAt(sampled[399]!, { buttons: 0 }));
    const stored = drawings()[0]!.points;
    expect(stored.length / 2).toBeLessThan(120);
    expect(stored.length / 2).toBeGreaterThan(10);
    // Every pointer position is within ~1.5 px (screen) of the stored polyline.
    const polyline: { x: number; y: number }[] = [];
    for (let i = 0; i < stored.length; i += 2) polyline.push(screenOf({ x: stored[i]!, y: stored[i + 1]! }));
    for (const p of sampled) {
      const nearest = Math.min(
        ...polyline.slice(1).map((q, i) => {
          const a = polyline[i]!;
          const t = Math.max(
            0,
            Math.min(
              1,
              ((p.x - a.x) * (q.x - a.x) + (p.y - a.y) * (q.y - a.y)) /
                ((q.x - a.x) ** 2 + (q.y - a.y) ** 2 || 1),
            ),
          );
          return Math.hypot(a.x + t * (q.x - a.x) - p.x, a.y + t * (q.y - a.y) - p.y);
        }),
      );
      expect(nearest).toBeLessThan(1.5);
    }
  });

  it("the tolerance is in screen pixels, so a zoomed-in stroke keeps more detail than a zoomed-out one", () => {
    const draw = () => {
      penTool.onPointerDown?.(pointerAt({ x: 100, y: 300 }));
      for (let i = 1; i <= 300; i++)
        penTool.onPointerMove?.(pointerAt({ x: 100 + i * 2, y: 300 + Math.sin(i / 6) * 30 }));
      penTool.onPointerUp?.(pointerAt({ x: 700, y: 300 + Math.sin(50) * 30 }, { buttons: 0 }));
      return drawings()[0]!.points.length;
    };
    resetBoard(0);
    const fit = draw();
    resetBoard(0);
    useAppStore.getState().zoomBy(4, { x: 450, y: 300 });
    const zoomed = draw();
    // Same pointer path, but 4x zoomed in covers a smaller map area: a screen-pixel tolerance is a smaller game distance
    // there, yet the stroke has the same screen shape, so the counts are of the same order.
    expect(zoomed / fit).toBeGreaterThan(0.5);
    expect(zoomed / fit).toBeLessThan(2);
  });

  it("caps the stored point count", () => {
    penTool.onPointerDown?.(pointerAt({ x: 100, y: 100 }));
    // A scribble no tolerance can reduce much: alternating far jumps.
    for (let i = 1; i <= 800; i++)
      penTool.onPointerMove?.(pointerAt({ x: 100 + (i % 2) * 600, y: 100 + (i % 7) * 60 + (i % 3) * 5 }));
    penTool.onPointerUp?.(pointerAt({ x: 700, y: 400 }, { buttons: 0 }));
    expect(drawings()[0]!.points.length / 2).toBeLessThanOrEqual(FREEHAND_MAX_POINTS);
    expectValidBoard();
  });

  it("a single short tick is a click, not a stroke", () => {
    penTool.onPointerDown?.(pointerAt({ x: 300, y: 300 }));
    penTool.onPointerMove?.(pointerAt({ x: 301, y: 300 }));
    penTool.onPointerUp?.(pointerAt({ x: 301, y: 300 }, { buttons: 0 }));
    expect(items()).toHaveLength(0);
  });
});
