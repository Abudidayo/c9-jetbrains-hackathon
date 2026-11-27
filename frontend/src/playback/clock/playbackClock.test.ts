import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPlaybackClock } from "./playbackClock";

/** A rAF the test steps by hand: `frame(ms)` runs the pending callback at that timestamp. */
function fakeFrames() {
  let pending: ((t: number) => void) | null = null;
  let id = 0;
  return {
    requestFrame: (cb: (t: number) => void) => {
      pending = cb;
      return ++id;
    },
    cancelFrame: () => {
      pending = null;
    },
    frame(timestamp: number) {
      const cb = pending;
      pending = null;
      cb?.(timestamp);
    },
    hasPending: () => pending !== null,
  };
}

describe("playback clock", () => {
  let frames: ReturnType<typeof fakeFrames>;
  beforeEach(() => {
    vi.useFakeTimers();
    frames = fakeFrames();
  });
  afterEach(() => vi.useRealTimers());

  const make = (end = 10_000) => {
    const clock = createPlaybackClock({ ...frames });
    clock.setEnd(end);
    return clock;
  };

  it("advances by real elapsed time x speed", () => {
    const clock = make();
    clock.play();
    frames.frame(1000); // reference frame, adds nothing
    expect(clock.getTime()).toBe(0);
    frames.frame(1100);
    expect(clock.getTime()).toBeCloseTo(100);
    clock.setSpeed(4);
    frames.frame(1200);
    expect(clock.getTime()).toBeCloseTo(500);
    clock.setSpeed(0.5);
    frames.frame(1300);
    expect(clock.getTime()).toBeCloseTo(550);
  });

  it("pauses at the end of the round and says so once", () => {
    const clock = make(1000);
    const onEnded = vi.fn();
    const onUiTime = vi.fn();
    clock.configure({ onEnded, onUiTime });
    clock.setSpeed(4);
    clock.play();
    frames.frame(0);
    frames.frame(200);
    frames.frame(250); // 4 x 250 ms = 1000: reached
    expect(clock.getTime()).toBe(1000);
    expect(clock.isPlaying()).toBe(false);
    expect(frames.hasPending()).toBe(false);
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(onUiTime).toHaveBeenLastCalledWith(1000, "end");
  });

  it("does not start at the end of a round", () => {
    const clock = make(1000);
    clock.seek(1000);
    clock.play();
    expect(clock.isPlaying()).toBe(false);
  });

  it("a tab that was hidden does not make time jump", () => {
    const clock = make(600_000);
    clock.play();
    frames.frame(0);
    frames.frame(16);
    const before = clock.getTime();
    frames.frame(16 + 3_600_000); // an hour later, first frame back
    expect(clock.getTime() - before).toBeLessThanOrEqual(250);
    // And when the page tells us it was hidden, the first frame back adds nothing at all.
    document.dispatchEvent(new Event("visibilitychange"));
    const t = clock.getTime();
    frames.frame(16 + 7_200_000);
    expect(clock.getTime()).toBe(t);
  });

  it("notifies subscribers on every frame and on a seek, and the UI at a throttled rate", () => {
    const clock = make();
    const frame = vi.fn();
    const ui = vi.fn();
    clock.subscribe(frame);
    clock.configure({ onUiTime: ui });
    clock.seek(500);
    expect(frame).toHaveBeenLastCalledWith(500);
    expect(ui).toHaveBeenLastCalledWith(500, "seek");
    ui.mockClear();
    clock.play();
    for (let t = 0; t <= 1000; t += 16) frames.frame(t); // ~60 frames in one second
    expect(frame.mock.calls.length).toBeGreaterThan(55);
    const ticks = ui.mock.calls.filter((c) => c[1] === "tick").length;
    expect(ticks).toBeGreaterThanOrEqual(10);
    expect(ticks).toBeLessThanOrEqual(14);
  });

  it("clamps a seek to the round and treats NaN as 0; unsubscribing stops calls", () => {
    const clock = make(5000);
    expect(clock.seek(-5)).toBe(0);
    expect(clock.seek(9999)).toBe(5000);
    expect(clock.seek(Number.NaN)).toBe(0);
    const listener = vi.fn();
    const off = clock.subscribe(listener);
    off();
    clock.seek(100);
    expect(listener).not.toHaveBeenCalled();
  });

  it("pause stops the frames and keeps the time; shrinking the end pulls time back inside", () => {
    const clock = make();
    clock.play();
    frames.frame(0);
    frames.frame(200);
    clock.pause();
    expect(frames.hasPending()).toBe(false);
    expect(clock.getTime()).toBeCloseTo(200);
    clock.setEnd(150);
    expect(clock.getTime()).toBe(150);
  });
});
