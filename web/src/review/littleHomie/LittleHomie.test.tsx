import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LittleHomieFace } from "../evaluation/LittleHomieFace";
import { animations, palette, pictures, type HomieState } from "./art";
import { LittleHomie } from "./LittleHomie";

const drawing = (html: string) => html.replace(/^<svg[^>]*>/, "");
// Each picture sets the timer for the next one, so time passes in small steps.
function pass(ms: number, each: () => void = () => undefined) {
  for (let passed = 0; passed < ms; passed += 50) {
    act(() => { vi.advanceTimersByTime(50); });
    each();
  }
}
const allowMotion = (matches: boolean) => vi.stubGlobal("matchMedia", () => ({
  matches, addEventListener: () => undefined, removeEventListener: () => undefined,
}));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("the art", () => {
  it("has every picture the states use, each a full block of pixels in the palette's colours", () => {
    const tracks = Object.values(animations).flatMap(({ body, effect }) => effect ? [body, effect] : [body]);
    const used = new Set(tracks.flatMap((track) => [track.still, ...track.steps.map(([picture]) => picture)]));
    used.delete("");
    expect([...used].sort()).toEqual(Object.keys(pictures).sort());
    for (const [name, [, , width, pixels]] of Object.entries(pictures)) {
      const runs = [...pixels.matchAll(/(\d*)(\D)/g)];
      expect(runs.reduce((total, [, count]) => total + Number(count || 1), 0) % width, name).toBe(0);
      expect(runs.every(([, , colour]) => colour === "." || colour! in palette), name).toBe(true);
    }
  });
});

describe("LittleHomie", () => {
  it.each(Object.keys(animations))("moves when %s, and starts again from its first picture", (name) => {
    allowMotion(true);
    const [state, side] = name.split(" ") as [HomieState, "left" | undefined];
    const { container } = render(<LittleHomie state={state} side={side} />);
    const first = container.innerHTML;
    const seen = new Set([first]);
    pass(3_000, () => seen.add(container.innerHTML));
    expect(seen.size).toBeGreaterThan(1);
    cleanup();
    const again = render(<LittleHomie state="idle" />);
    again.rerender(<LittleHomie state={state} side={side} />);
    expect(again.container.innerHTML).toBe(first);
  });

  it.each(Object.keys(animations))("changes to its %s picture and stays still with reduced motion", (name) => {
    allowMotion(false);
    const [state, side] = name.split(" ") as [HomieState, "left" | undefined];
    const { container } = render(<LittleHomie state={state} side={side} />);
    const first = container.innerHTML;
    expect(first).toContain("<path");
    pass(3_000);
    expect(container.innerHTML).toBe(first);
  });

  it("plays landing once and ends standing as the face beside a title does", () => {
    allowMotion(true);
    const { container } = render(<LittleHomie state="landing" />);
    pass(3_000);
    const face = render(<LittleHomieFace />).container.innerHTML;
    expect(drawing(container.innerHTML).replace(/<g[^>]*><\/g>/, "")).toBe(drawing(face));
  });

  it("faces right where a side is not drawn", () => {
    const { container, rerender } = render(<LittleHomie state="thinking" side="left" />);
    const turned = container.innerHTML;
    rerender(<LittleHomie state="thinking" />);
    expect(container.innerHTML).toBe(turned);
  });
});
