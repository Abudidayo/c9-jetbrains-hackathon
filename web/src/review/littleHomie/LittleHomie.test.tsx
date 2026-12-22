import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LittleHomieFace } from "../evaluation/LittleHomieFace";
import { animations, palette, pictures, type HomieSide, type HomieState, type Track } from "./art";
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
  const length = ({ steps }: Track) => steps.reduce((total, [, ms]) => total + ms, 0);
  const shownIn = (container: HTMLElement) => ({
    body: [...container.querySelectorAll("svg > path")].map((path) => path.outerHTML).join(""),
    effect: container.querySelector("g")?.innerHTML,
  });
  const named = (name: string) => name.split(" ") as [HomieState, HomieSide | undefined];

  it.each(Object.entries(animations))("plays %s through, and again unless it plays once", (name, { body, effect }) => {
    allowMotion(true);
    const [state, side] = named(name);
    const { container } = render(<LittleHomie state={state} side={side} />);
    const shown = () => shownIn(container);
    const first = shown();
    const longest = Math.max(length(body), effect ? length(effect) : 0) + 200;
    const seen = () => {
      const pictures = { body: new Set([shown().body]), effect: new Set([shown().effect]) };
      pass(longest, () => { pictures.body.add(shown().body); pictures.effect.add(shown().effect); });
      return pictures;
    };
    expect(seen().body.size).toBeGreaterThan(1);
    const later = seen();
    expect(later.body.size > 1).toBe(!body.once);
    if (effect && effect.steps.length > 1) expect(later.effect.size > 1).toBe(!effect.once);
    // A state with an opening (hover) goes back to the step after it.
    if (body.loop) expect(later.body).not.toContain(first.body);
    // Another state, part way through, gives way to this one's first pictures.
    const other = render(<LittleHomie state={state === "thinking" ? "talking" : "thinking"} />);
    pass(1_000);
    other.rerender(<LittleHomie state={state} side={side} />);
    expect(shownIn(other.container)).toEqual(first);
  });

  it("stops and starts when reduced motion is turned on and off", () => {
    let matches = true;
    let change = () => undefined as void;
    vi.stubGlobal("matchMedia", () => ({
      get matches() { return matches; },
      addEventListener: (_: string, changed: () => void) => { const before = change; change = () => { before(); changed(); }; },
      removeEventListener: () => undefined,
    }));
    const { container } = render(<LittleHomie state="held" />);
    const moves = () => {
      const seen = new Set([container.innerHTML]);
      pass(500, () => seen.add(container.innerHTML));
      return seen.size > 1;
    };
    expect(moves()).toBe(true);
    matches = false;
    act(() => change());
    expect(moves()).toBe(false);
    matches = true;
    act(() => change());
    expect(moves()).toBe(true);
  });

  it.each(Object.keys(animations))("changes to its %s picture and stays still with reduced motion", (name) => {
    allowMotion(false);
    const [state, side] = named(name);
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
