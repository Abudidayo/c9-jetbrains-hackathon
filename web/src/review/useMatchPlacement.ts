import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

export type Placement = "header" | "bar";

/**
 * Where the match goes. It belongs in the app's top bar when it fits there: `available` is the room the bar gives it
 * and `needed` the width it takes unwrapped. Before the first measurement (`needed` is null) the bar is tried. A slot
 * that is not shown (the top bar drops it on the narrowest windows) has no room at all.
 */
export function placeMatch(available: number, needed: number | null, shown = true): Placement {
  return shown && (needed === null || needed <= available) ? "header" : "bar";
}

/** The width the match takes on one line, wherever it is now: in its own bar it may be wrapped. */
function naturalWidth(element: HTMLElement) {
  const { width, flexWrap } = element.style;
  element.style.width = "max-content";
  element.style.flexWrap = "nowrap";
  const natural = element.getBoundingClientRect().width;
  element.style.width = width;
  element.style.flexWrap = flexWrap;
  return natural;
}

/**
 * Decides whether the match sits in the app's top bar (`slot`) or in its own bar above the review tabs.
 *
 * It sits in the top bar when the width it needs on one line, after the slot's own divider, fits the width of the
 * slot, and is measured again whenever either changes (a window resize, a font arriving). The room the top bar gives
 * the slot does not depend on where the match is, so the match never moves back and forth on its own. Without a slot
 * (outside the app shell) the match stays in its own bar.
 */
export function useMatchPlacement(slot: HTMLElement | null, match: RefObject<HTMLElement | null>): Placement {
  const [placement, setPlacement] = useState<Placement>("header");
  // The slot's divider takes room before the match. It is read while the match is in the top bar and kept.
  const lead = useRef(0);

  useLayoutEffect(() => {
    if (!slot) return;

    function decide(fromObserver: boolean) {
      const element = match.current;
      if (!slot || !element) return;
      if (slot.contains(element)) {
        lead.current = Math.max(0, element.getBoundingClientRect().left - slot.getBoundingClientRect().left);
      }
      const needed = Math.ceil(lead.current + naturalWidth(element));
      const next = placeMatch(slot.clientWidth, needed, getComputedStyle(slot).display !== "none");
      // A change found while the browser is laying out is applied at once, so no frame shows the match overlapping.
      if (fromObserver) flushSync(() => setPlacement(next));
      else setPlacement(next);
    }

    decide(false);
    if (typeof ResizeObserver === "undefined") {
      const onResize = () => decide(true);
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
    }
    const observer = new ResizeObserver(() => decide(true));
    observer.observe(slot);
    if (match.current) observer.observe(match.current);
    return () => observer.disconnect();
  }, [slot, match, placement]);

  return slot ? placement : "bar";
}
