import { act } from "@testing-library/react";
import { vi } from "vitest";

/** Stands in for the browser's IntersectionObserver, so a test can scroll to the end of a list. */
export function watchScrolling() {
  const watchers = new Set<{ callback: IntersectionObserverCallback; targets: Set<Element> }>();
  class FakeObserver {
    readonly root = null;
    readonly rootMargin = "";
    readonly thresholds = [];
    private readonly watcher;
    constructor(callback: IntersectionObserverCallback) {
      this.watcher = { callback, targets: new Set<Element>() };
      watchers.add(this.watcher);
    }
    observe(target: Element) { this.watcher.targets.add(target); }
    unobserve(target: Element) { this.watcher.targets.delete(target); }
    disconnect() { watchers.delete(this.watcher); }
    takeRecords() { return []; }
  }
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  return {
    /** Brings every watched end of a list into view, as scrolling down to it would. */
    reachEnd: () => act(() => {
      for (const { callback, targets } of [...watchers]) {
        const entries = [...targets].map((target) => ({ isIntersecting: true, target }) as IntersectionObserverEntry);
        if (entries.length) callback(entries, {} as IntersectionObserver);
      }
    }),
    watching: () => [...watchers].reduce((count, { targets }) => count + targets.size, 0),
  };
}
