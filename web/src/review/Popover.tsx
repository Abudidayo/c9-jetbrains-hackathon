import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";

// The room kept clear at the window's edges, and between the pop-up and its button.
const EDGE = 8;
const GAP = 8;

const tabbable = "summary, button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex='-1'])";

/** A group of radio buttons is one Tab stop, as the browser treats it. */
const tabStop = (element: Element | null) =>
  element instanceof HTMLInputElement && element.type === "radio" && element.name ? `radio:${element.name}` : element;

/** In a section that is closed, where Tab never goes. The line that opens the section is outside it. */
const folded = (element: Element) =>
  Boolean((element.matches("summary") ? element.parentElement?.parentElement : element)?.closest("details:not([open])"));

/**
 * A pop-up next to the button that opened it: above it by default, below when there is no room. A click outside or
 * Esc closes it, and Esc gives the focus back to the button. It is drawn on the page, so a panel's own scrolling never
 * cuts it off. It takes the focus when it opens; Tab goes through it and then on from its button, and Shift+Tab from
 * its start goes back to the button.
 */
export function Popover({ anchor, close, label, align = "end", side = "up", className, keepWith, children }: {
  anchor: RefObject<HTMLElement | null>; close: (refocus: boolean) => void; label: string;
  align?: "start" | "end"; side?: "up" | "down" | "right"; className?: string;
  /** What else on the page belongs with the pop-up, such as a card it opens: a click or Esc there keeps it open. */
  keepWith?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const closeLatest = useRef(close);
  useLayoutEffect(() => { closeLatest.current = close; });

  useLayoutEffect(() => {
    const fit = () => {
      const button = anchor.current?.getBoundingClientRect();
      const own = box.current?.getBoundingClientRect();
      if (!button || !own) return;
      const room = { width: window.innerWidth, height: window.innerHeight };
      // All of it, with what is scrolled out of sight.
      const full = Math.max(own.height, box.current?.scrollHeight ?? own.height);
      let maxHeight = room.height - EDGE * 2;
      let left: number;
      let top: number;
      if (side === "right") {
        left = button.right + GAP;
        top = button.top;
      } else {
        left = align === "end" ? button.right - own.width : button.left;
        // On the side asked for if all of it fits there, or else on the other. Where neither has the room it takes the
        // larger one and scrolls, so it never covers its own button.
        const above = button.top - GAP - EDGE;
        const below = room.height - EDGE - button.bottom - GAP;
        const [asked, other] = side === "up" ? [above, below] : [below, above];
        const goesAsAsked = full <= asked || (full > other && asked >= other);
        maxHeight = Math.max(0, Math.min(maxHeight, goesAsAsked ? asked : other));
        top = (side === "up") === goesAsAsked ? button.top - GAP - Math.min(full, maxHeight) : button.bottom + GAP;
      }
      setPlace({
        left: Math.max(EDGE, Math.min(room.width - own.width - EDGE, left)),
        top: Math.max(EDGE, Math.min(room.height - Math.min(full, maxHeight) - EDGE, top)),
        maxHeight,
      });
    };
    fit();
    // What fills it can come a moment after it opens, as the map key does. It moves before the next frame is drawn,
    // never on a frame after it is seen.
    const refit = () => flushSync(fit);
    const resized = typeof ResizeObserver === "function" ? new ResizeObserver(refit) : null;
    const filled = typeof MutationObserver === "function" ? new MutationObserver(refit) : null;
    if (box.current) {
      resized?.observe(box.current);
      filled?.observe(box.current, { childList: true, subtree: true, characterData: true });
    }
    // The page can scroll under it, as on a phone. It stays beside its button, and closes when the button is gone.
    const scrolled = (event: Event) => {
      if (event.target instanceof Node && box.current?.contains(event.target)) return;
      const button = anchor.current?.getBoundingClientRect();
      if (button && (button.bottom <= 0 || button.top >= window.innerHeight)) closeLatest.current(false);
      else fit();
    };
    window.addEventListener("resize", fit);
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    return () => {
      resized?.disconnect();
      filled?.disconnect();
      window.removeEventListener("resize", fit);
      document.removeEventListener("scroll", scrolled, { capture: true });
    };
  }, [anchor, align, side]);

  useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (box.current?.contains(target) || anchor.current?.contains(target)) return;
      if (keepWith && target instanceof Element && target.closest(keepWith)) return;
      closeLatest.current(false);
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      // The card handles its own Esc, back to the round it is for.
      if (keepWith && event.target instanceof Element && event.target.closest(keepWith)) return;
      event.preventDefault();
      event.stopPropagation();
      closeLatest.current(true);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", keys, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", keys, true);
    };
  }, [anchor, keepWith]);

  // Only once it has its place: until then it is hidden, and a hidden box can't take the focus.
  const placed = place.visibility === undefined;
  useEffect(() => {
    if (placed) box.current?.focus({ preventScroll: true });
  }, [placed]);

  // Drawn at the end of the page, the pop-up sits in the Tab order right after its button.
  function keys(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
    const stops = [...new Set(Array.from(box.current?.querySelectorAll<HTMLElement>(tabbable) ?? [])
      .filter(element => !element.closest("[hidden], [inert]") && !folded(element)).map(tabStop))];
    const at = stops.indexOf(tabStop(document.activeElement));
    if (event.shiftKey && at <= 0) {
      event.preventDefault();
      closeLatest.current(true);
    } else if (!event.shiftKey && at === stops.length - 1) {
      // On from the button: the browser's own Tab then moves past it.
      anchor.current?.focus({ preventScroll: true });
      closeLatest.current(false);
    }
  }

  return createPortal(
    <div ref={box} className={`review-pop popup-surface${className ? ` ${className}` : ""}`} role="dialog" aria-label={label}
      tabIndex={-1} style={place} onKeyDown={keys}>
      {children}
    </div>,
    document.body,
  );
}
