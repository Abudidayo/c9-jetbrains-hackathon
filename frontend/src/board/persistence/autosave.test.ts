import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOSAVE_DELAY_MS, AUTOSAVE_MAX_WAIT_MS, createAutosaver } from "./autosave";

interface Doc {
  v: number;
  empty?: boolean;
}

function setup() {
  let current: Doc | null = { v: 0 };
  const listeners = new Set<() => void>();
  const saved: Doc[] = [];
  const events: string[] = [];
  const autosaver = createAutosaver<Doc>({
    read: () => current,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    shouldSave: (doc) => !doc.empty,
    save: (doc) => saved.push(doc),
    onPending: () => events.push("pending"),
    onSkipped: () => events.push("skipped"),
  });
  const change = (doc: Doc | null) => {
    current = doc;
    listeners.forEach((listener) => listener());
  };
  return { autosaver, change, saved, events, listeners };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createAutosaver", () => {
  it("saves once, after the debounce, with the latest value", () => {
    const { autosaver, change, saved, events } = setup();
    autosaver.start();
    change({ v: 1 });
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1);
    change({ v: 2 });
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS - 1);
    expect(saved).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(saved).toEqual([{ v: 2 }]);
    expect(events).toEqual(["pending", "pending"]);
    vi.advanceTimersByTime(10_000);
    expect(saved).toHaveLength(1);
  });

  it("ignores updates that leave the value as it was", () => {
    const { autosaver, saved, listeners } = setup();
    autosaver.start();
    listeners.forEach((listener) => listener());
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(saved).toEqual([]);
  });

  it("still saves a value that is edited without a pause, at least every few seconds", () => {
    const { autosaver, change, saved } = setup();
    autosaver.start();
    for (let step = 1; step <= 40; step++) {
      change({ v: step });
      vi.advanceTimersByTime(200);
    }
    expect(saved.length).toBeGreaterThanOrEqual(Math.floor(8000 / AUTOSAVE_MAX_WAIT_MS));
    expect(saved.length).toBeLessThanOrEqual(3);
  });

  it("does not save a value that must not be saved, and says so", () => {
    const { autosaver, change, saved, events } = setup();
    autosaver.start();
    change({ v: 1 });
    change({ v: 2, empty: true });
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(saved).toEqual([]);
    expect(events).toEqual(["pending", "skipped"]);
  });

  it("flush writes a waiting change at once and only once", () => {
    const { autosaver, change, saved } = setup();
    autosaver.start();
    change({ v: 1 });
    autosaver.flush();
    expect(saved).toEqual([{ v: 1 }]);
    autosaver.flush();
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(saved).toHaveLength(1);
  });

  it("flushes when the page is hidden or closed, and not when it becomes visible", () => {
    const { autosaver, change, saved } = setup();
    autosaver.start();
    change({ v: 1 });
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(saved).toEqual([]);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(saved).toEqual([{ v: 1 }]);

    change({ v: 2 });
    window.dispatchEvent(new Event("pagehide"));
    expect(saved).toEqual([{ v: 1 }, { v: 2 }]);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  });

  it("markSaved drops a waiting write and does not write the same value again", () => {
    const { autosaver, change, saved } = setup();
    autosaver.start();
    change({ v: 1 });
    const loaded = { v: 9 };
    change(loaded);
    autosaver.markSaved(loaded);
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(saved).toEqual([]);
  });

  it("stop cancels the timer and the listeners", () => {
    const { autosaver, change, saved, listeners } = setup();
    autosaver.start();
    change({ v: 1 });
    autosaver.stop();
    expect(listeners.size).toBe(0);
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    window.dispatchEvent(new Event("pagehide"));
    expect(saved).toEqual([]);
  });

  it("copes with the value disappearing", () => {
    const { autosaver, change, saved } = setup();
    autosaver.start();
    change(null);
    vi.advanceTimersByTime(AUTOSAVE_DELAY_MS * 2);
    expect(saved).toEqual([]);
  });
});
