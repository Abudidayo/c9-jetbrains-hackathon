import { describe, expect, it } from "vitest";
import { classifyWheel, type WheelInput } from "./wheel";

const wheel = (over: Partial<WheelInput>): WheelInput => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  shiftKey: false,
  ...over,
});
const never = Number.NEGATIVE_INFINITY;

describe("classifyWheel", () => {
  it("zooms in on a mouse wheel notch away from the user and out toward", () => {
    const up = classifyWheel(wheel({ deltaY: -100 }), 0, never);
    const down = classifyWheel(wheel({ deltaY: 100 }), 0, never);
    expect(up).toMatchObject({ kind: "zoom" });
    expect(up.kind === "zoom" && up.factor).toBeGreaterThan(1);
    expect(down.kind === "zoom" && down.factor).toBeLessThan(1);
  });

  it("zooms by the same amount in and out (a notch up then down is neutral)", () => {
    const up = classifyWheel(wheel({ deltaY: -100 }), 0, never);
    const down = classifyWheel(wheel({ deltaY: 100 }), 0, never);
    expect(up.kind === "zoom" && down.kind === "zoom" && up.factor * down.factor).toBeCloseTo(1, 10);
  });

  it("treats line-based wheels (Firefox) as a mouse", () => {
    expect(classifyWheel(wheel({ deltaY: -3, deltaMode: 1 }), 0, never).kind).toBe("zoom");
  });

  it("zooms on a trackpad pinch (ctrl + wheel) finely", () => {
    const pinch = classifyWheel(wheel({ deltaY: -4, ctrlKey: true }), 0, never);
    expect(pinch.kind).toBe("zoom");
    expect(pinch.kind === "zoom" && pinch.factor).toBeGreaterThan(1);
    expect(pinch.kind === "zoom" && pinch.factor).toBeLessThan(1.1);
  });

  it("pans on a two-finger scroll (horizontal movement or fractional deltas)", () => {
    const diagonal = classifyWheel(wheel({ deltaX: 6, deltaY: 12 }), 0, never);
    expect(diagonal).toEqual({ kind: "pan", dx: -6, dy: -12, trackpad: true });
    expect(classifyWheel(wheel({ deltaY: 7.5 }), 0, never)).toMatchObject({ kind: "pan", trackpad: true });
  });

  it("keeps treating events right after a trackpad one as trackpad scrolling", () => {
    expect(classifyWheel(wheel({ deltaY: 9 }), 1000, 900)).toMatchObject({ kind: "pan" });
    expect(classifyWheel(wheel({ deltaY: 9 }), 5000, 900)).toMatchObject({ kind: "zoom" });
  });

  it("pans sideways on shift + mouse wheel", () => {
    expect(classifyWheel(wheel({ deltaY: 100, shiftKey: true }), 0, never)).toMatchObject({
      kind: "pan",
      dy: 0,
    });
  });
});
