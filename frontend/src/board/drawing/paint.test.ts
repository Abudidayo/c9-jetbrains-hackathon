import { describe, expect, it } from "vitest";
import { measureNote } from "./noteMetrics";
import { arrowHead, paintDrawing, paintDrawingHit } from "./paintDrawing";
import { paintNote } from "./paintNote";
import type { Pen } from "./pen";
import {
  HALO_PX,
  MIN_HEAD_PX,
  MIN_STROKE_PX,
  arrowHeadPx,
  haloColor,
  isLightColor,
  strokeScreenPx,
  textColorOn,
} from "./strokeSizing";
import { drawing } from "./testUtils";

type Call = [string, ...unknown[]];

function recorder() {
  const calls: Call[] = [];
  const pen = new Proxy({} as Pen, {
    get:
      (_, name: string) =>
      (...args: unknown[]) =>
        calls.push([name, ...args]),
  });
  return { pen, calls };
}

const attrs = (calls: Call[], name: string) =>
  calls.filter((c) => c[0] === "setAttr" && c[1] === name).map((c) => c[2]);
const stage = (...xy: number[]) =>
  xy.reduce<{ x: number; y: number }[]>(
    (acc, v, i) => (i % 2 ? ((acc[acc.length - 1]!.y = v), acc) : [...acc, { x: v, y: 0 }]),
    [],
  );

describe("stroke sizing (width is in stage pixels; on screen it follows the zoom, with a floor)", () => {
  it("scales with the zoom and never gets thinner than the floor", () => {
    expect(strokeScreenPx(5, 1)).toBe(5);
    expect(strokeScreenPx(5, 2)).toBe(10);
    expect(strokeScreenPx(5, 0.5)).toBe(2.5);
    expect(strokeScreenPx(3, 0.1)).toBe(MIN_STROKE_PX);
    expect(strokeScreenPx(1, 0.01)).toBe(MIN_STROKE_PX);
  });

  it("arrow heads grow with the stroke, with a floor, and keep their proportions", () => {
    expect(arrowHeadPx(1.5).length).toBe(MIN_HEAD_PX);
    expect(arrowHeadPx(10).length).toBe(40);
    const a = arrowHeadPx(10);
    expect(a.halfWidth / a.length).toBeCloseTo(0.42);
  });

  it("outlines are light round dark ink and dark round light ink", () => {
    expect(isLightColor("#111111")).toBe(false);
    expect(isLightColor("#FFFFFF")).toBe(true);
    expect(isLightColor("#FFE14D")).toBe(true);
    expect(haloColor("#111111")).toMatch(/255, 255, 255/);
    expect(haloColor("#FFFFFF")).toMatch(/8, 10, 14/);
    expect(textColorOn("#111111")).toBe("#ffffff");
    expect(textColorOn("#FFFFFF")).not.toBe("#ffffff");
  });
});

describe("arrowHead", () => {
  it("has its tip at the end, perpendicular corners, and the size for the zoom", () => {
    const head = arrowHead({ x: 0, y: 0 }, { x: 200, y: 0 }, 5, 1)!;
    expect(head.tip).toEqual({ x: 200, y: 0 });
    const length = arrowHeadPx(5).length;
    expect(head.base.x).toBeCloseTo(200 - length);
    expect(head.left.x).toBeCloseTo(head.base.x);
    expect(head.right.x).toBeCloseTo(head.base.x);
    expect(head.left.y).toBeCloseTo(-head.right.y);
    expect(Math.abs(head.left.y)).toBeCloseTo(arrowHeadPx(5).halfWidth);
  });

  it("stays the same size on screen while the stage zooms (the geometry is in stage pixels)", () => {
    const at1 = arrowHead({ x: 0, y: 0 }, { x: 2000, y: 0 }, 5, 1)!;
    const at2 = arrowHead({ x: 0, y: 0 }, { x: 2000, y: 0 }, 5, 2)!;
    expect((at1.tip.x - at1.base.x) * 1).toBeCloseTo((at2.tip.x - at2.base.x) * 2);
  });

  it("points along the arrow in any direction", () => {
    const head = arrowHead({ x: 10, y: 10 }, { x: 10, y: 210 }, 4, 1)!;
    expect(head.base.x).toBeCloseTo(10);
    expect(head.base.y).toBeLessThan(210);
    expect(Math.abs(head.left.x - head.right.x)).toBeGreaterThan(5);
  });

  it("shrinks on a very short arrow and is null for a zero-length one", () => {
    const short = arrowHead({ x: 0, y: 0 }, { x: 6, y: 0 }, 5, 1)!;
    expect(short.tip.x - short.base.x).toBeLessThan(6);
    expect(arrowHead({ x: 0, y: 0 }, { x: 0.1, y: 0 }, 5, 1)).toBeNull();
  });
});

describe("paintDrawing", () => {
  const arrow = drawing("a", "arrow", [0, 0, 1, 1], "#FF4655");

  it("draws an outline pass wider than the ink pass, then the ink", () => {
    const { pen, calls } = recorder();
    paintDrawing(pen, arrow, stage(10, 10, 210, 10), 1);
    const widths = attrs(calls, "lineWidth") as number[];
    // shaft halo, shaft ink, head halo, head ink
    expect(widths).toEqual([5 + HALO_PX * 2, 5, 5 + HALO_PX * 2, 5]);
    const strokes = attrs(calls, "strokeStyle");
    expect(strokes[0]).toBe(haloColor("#FF4655"));
    expect(strokes[1]).toBe("#FF4655");
    expect(calls.filter((c) => c[0] === "fill")).toHaveLength(1);
  });

  it("converts screen sizes to stage pixels: zoomed in the line is thicker on screen but the halo stays 1.5 px", () => {
    const { pen, calls } = recorder();
    paintDrawing(pen, drawing("l", "line", [0, 0, 1, 1]), stage(0, 0, 100, 0), 2);
    // ink is 5 stage px = 10 screen px = 5 in the scaled layer; the halo adds 1.5 screen px each side = 0.75 stage px.
    expect(attrs(calls, "lineWidth")).toEqual([10 / 2 + (HALO_PX * 2) / 2, 5]);
  });

  it("applies the floor when zoomed far out", () => {
    const { pen, calls } = recorder();
    paintDrawing(pen, drawing("l", "line", [0, 0, 1, 1]), stage(0, 0, 100, 0), 0.1);
    expect((attrs(calls, "lineWidth") as number[])[1]).toBeCloseTo(MIN_STROKE_PX / 0.1);
  });

  it("paints rect, circle and freehand, and skips an empty drawing", () => {
    for (const shape of ["rect", "circle", "line"] as const) {
      const { pen, calls } = recorder();
      paintDrawing(pen, drawing("d", shape, [0, 0, 1, 1]), stage(0, 0, 80, 60), 1);
      expect(calls.filter((c) => c[0] === "stroke").length).toBeGreaterThanOrEqual(2);
    }
    const circle = recorder();
    paintDrawing(circle.pen, drawing("c", "circle", [0, 0, 1, 1]), stage(10, 10, 40, 10), 1);
    expect(circle.calls.find((c) => c[0] === "arc")).toEqual(["arc", 10, 10, 30, 0, Math.PI * 2]);

    const freehand = recorder();
    const pts = Array.from({ length: 30 }, (_, i) => ({ x: i * 4, y: Math.sin(i / 3) * 10 }));
    paintDrawing(freehand.pen, drawing("f", "freehand", [0, 0, 1, 1]), pts, 1);
    expect(freehand.calls.some((c) => c[0] === "quadraticCurveTo")).toBe(true);
    expect(freehand.calls.filter((c) => c[0] === "fill")).toHaveLength(1);

    const empty = recorder();
    paintDrawing(empty.pen, arrow, stage(10, 10, 10, 10), 1);
    expect(empty.calls).toEqual([]);
  });

  it("paints black ink with a light outline", () => {
    const { pen, calls } = recorder();
    paintDrawing(pen, drawing("k", "line", [0, 0, 1, 1], "#111111"), stage(0, 0, 100, 0), 1);
    expect(attrs(calls, "strokeStyle")).toEqual([haloColor("#111111"), "#111111"]);
    expect(haloColor("#111111")).toContain("255, 255, 255");
  });
});

describe("hit areas", () => {
  it("are at least 16 screen pixels wide however thin the stroke", () => {
    const { pen, calls } = recorder();
    paintDrawingHit(pen, drawing("l", "line", [0, 0, 1, 1]), stage(0, 0, 100, 0), 1, "rgb(1,2,3)");
    expect(attrs(calls, "lineWidth")[0]).toBeGreaterThanOrEqual(16);
    expect(attrs(calls, "strokeStyle")[0]).toBe("rgb(1,2,3)");
    const zoomedOut = recorder();
    paintDrawingHit(
      zoomedOut.pen,
      drawing("l", "line", [0, 0, 1, 1]),
      stage(0, 0, 100, 0),
      0.25,
      "rgb(1,2,3)",
    );
    expect(attrs(zoomedOut.calls, "lineWidth")[0]).toBeGreaterThanOrEqual(16 / 0.25);
  });
});

describe("paintNote", () => {
  it("draws the label in screen pixels, in readable colours, line by line", () => {
    const { pen, calls } = recorder();
    paintNote(pen, { text: "Smoke\nlong wall", color: "#111111" });
    expect(attrs(calls, "fillStyle")).toEqual(["#111111", "#ffffff"]);
    const texts = calls.filter((c) => c[0] === "fillText");
    expect(texts.map((c) => c[1])).toEqual(["Smoke", "long wall"]);
    expect((texts[1]![3] as number) - (texts[0]![3] as number)).toBe(17);
  });

  it("measures labels from their text: wider text, more lines, a minimum width", () => {
    const short = measureNote("a");
    const long = measureNote("a much longer line of text");
    const two = measureNote("a\nb");
    expect(long.width).toBeGreaterThan(short.width);
    expect(two.height).toBeGreaterThan(short.height);
    expect(short.width).toBeGreaterThanOrEqual(72);
  });

  it("wraps a long line at spaces, and a word too long for a line inside the word", () => {
    const text =
      "Team Alpha cast Omen Dark Cover, then KAY/O FLASH/drive, then Jett Tailwind in the first 40 s";
    const wrapped = measureNote(text);
    expect(wrapped.lines.length).toBeGreaterThan(1);
    expect(wrapped.lines.join(" ")).toBe(text);
    expect(wrapped.width).toBeLessThanOrEqual(240 + 18);
    expect(wrapped.height).toBe(wrapped.lines.length * 17 + 10);
    const word = measureNote("x".repeat(120));
    expect(word.lines.length).toBeGreaterThan(1);
    expect(word.lines.join("")).toBe("x".repeat(120));
    expect(word.width).toBeLessThanOrEqual(240 + 18);
  });
});
