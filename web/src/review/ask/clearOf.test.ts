import { describe, expect, it } from "vitest";
import { clearOf } from "./clearOf";

const dock = { width: 142, height: 52 };
const map = { left: 0, top: 0, right: 700, bottom: 680 };
const appearance = { left: 16, top: 10, right: 50, bottom: 44 };
const gap = (at: { x: number; y: number }, control: typeof appearance) =>
  Math.max(control.left - at.x - dock.width, at.x - control.right, control.top - at.y - dock.height, at.y - control.bottom);

describe("clearOf", () => {
  it("leaves a place that covers no control as it is", () => {
    expect(clearOf({ x: 300, y: 300 }, dock, [appearance], map)).toEqual({ x: 300, y: 300 });
  });

  it("goes to the nearest place beside a control it would cover", () => {
    expect(clearOf({ x: 40, y: 8 }, dock, [appearance], map)).toEqual({ x: 58, y: 8 });
    // Below it, with room for a bubble over little homie's head.
    expect(clearOf({ x: 8, y: 60 }, dock, [appearance], map)).toEqual({ x: 8, y: 80 });
  });

  it("covers none of several controls from anywhere on the map, and stays inside it", () => {
    const controls = [appearance, { left: 60, top: 10, right: 160, bottom: 40 }, { left: 300, top: 320, right: 400, bottom: 350 }];
    for (let x = 8; x <= 550; x += 14) for (let y = 8; y <= 620; y += 14) {
      const at = clearOf({ x, y }, dock, controls, map);
      for (const control of controls) expect(gap(at, control), `${x}, ${y}`).toBeGreaterThanOrEqual(8);
      expect(at.x >= 8 && at.x + dock.width <= 692 && at.y >= 8 && at.y + dock.height <= 672).toBe(true);
    }
  });
});
