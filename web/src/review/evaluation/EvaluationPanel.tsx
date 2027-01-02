import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { animated, fullPageTime, narrowWindow } from "./fullPage";

const easing = "cubic-bezier(.2, .7, .2, 1)";

/** Where the panel is laid out: beside the map, over the whole review, or over it on its way back. */
type Layout = "open" | "full" | "shrinking";

/** The first block in view under the panel's top bar, and how far below the panel's top it starts. */
interface Anchor {
  id: string;
  offset: number;
}

function topBlock(panel: HTMLElement): Anchor | null {
  const top = panel.getBoundingClientRect().top;
  // zero-ok: a pixel height, for a page without its top bar
  const under = top + (panel.querySelector<HTMLElement>(".evaluation-top")?.offsetHeight ?? 0);
  for (const block of panel.querySelectorAll<HTMLElement>(".evaluation-block")) {
    const box = block.getBoundingClientRect();
    if (box.top >= under - 1 && block.dataset.id) return { id: block.dataset.id, offset: box.top - top };
  }
  return null;
}

/** Scrolls the panel so the anchor's block starts where it did. */
function keep(panel: HTMLElement, anchor: Anchor) {
  const block = panel.querySelector<HTMLElement>(`.evaluation-block[data-id="${CSS.escape(anchor.id)}"]`);
  if (block) panel.scrollTop += block.getBoundingClientRect().top - panel.getBoundingClientRect().top - anchor.offset;
}

/**
 * The evaluation's column beside the map, which can fill the whole review. It grows and shrinks in one movement: the
 * panel is laid out over the review for the whole of it and clipped from the column's size to the review's, while the
 * page inside slides between its place in the column and the middle. The page takes its new width as the movement
 * starts, never at its end, and the words at the top of the panel stay in view. The map and the round under it stay
 * as they are.
 */
export function EvaluationPanel({ full, hidden, leaveFull, ref, children }: {
  full: boolean; hidden: boolean; leaveFull: () => void; ref?: Ref<HTMLDivElement>; children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [shrinking, setShrinking] = useState(false);
  const [wasFull, setWasFull] = useState(full);
  if (wasFull !== full) {
    setWasFull(full);
    setShrinking(!full && animated());
  }
  const layout: Layout = full ? "full" : shrinking ? "shrinking" : "open";
  const anchor = useRef<Anchor | null>(null);
  // The text boxes refit to their new width a moment after the move starts, so the anchor is held until they settle,
  // unless the coach scrolls first.
  const pinned = useRef<{ anchor: Anchor; until: number } | null>(null);
  const shown = useRef(layout);
  // The movement on its way: the panel's clip and the page's slide.
  const moving = useRef<Animation[]>([]);

  const setRefs = useCallback((element: HTMLDivElement | null) => {
    panel.current = element;
    if (typeof ref === "function") return ref(element);
    if (ref) ref.current = element;
  }, [ref]);

  // A window made narrow has no room for the full page, so the evaluation goes back to its place.
  const narrowed = useEffectEvent(() => leaveFull());
  useEffect(() => {
    if (!full || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(narrowWindow);
    const changed = () => { if (query.matches) narrowed(); };
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, [full]);

  useEffect(() => {
    const element = panel.current;
    // The scrolling part grows with the text; the page itself keeps at least the panel's height.
    const content = element?.querySelector<HTMLElement>(".evaluation-scroll");
    if (!element || !content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const pin = pinned.current;
      if (!pin) return;
      if (performance.now() > pin.until) pinned.current = null;
      else keep(element, pin.anchor);
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = panel.current;
    const page = element?.querySelector<HTMLElement>(".evaluation-page");
    if (!element || !page || shown.current === layout) return;
    shown.current = layout;
    // The same words stay at the top as the page takes its new width.
    const kept = anchor.current;
    if (kept) keep(element, kept);
    pinned.current = kept && { anchor: kept, until: performance.now() + fullPageTime + 400 };
    // Turned round on its way, it goes back from where it has got to.
    const turning = moving.current.some(running => running.playState === "running" || running.playState === "paused");
    const now = turning ? { clip: getComputedStyle(element).clipPath, opacity: Number(getComputedStyle(page).opacity) } : null;
    // zero-ok: a pixel offset, none when nothing was moving
    const shift = turning ? new DOMMatrixReadOnly(getComputedStyle(page).transform).m41 : 0;
    moving.current = [];
    for (const running of [...element.getAnimations?.() ?? [], ...page.getAnimations?.() ?? []]) running.cancel();
    // On the way back the page takes the column's width at once, so nothing changes when it lands there.
    if (layout === "shrinking") element.style.setProperty("--evaluation-column", `${element.parentElement?.clientWidth}px`);
    else element.style.removeProperty("--evaluation-column");
    if (layout === "open" || !animated()) return;
    const box = element.getBoundingClientRect();
    const column = (element.parentElement ?? element).getBoundingClientRect();
    const clipped = `inset(${column.top - box.top}px ${box.right - column.right}px ${box.bottom - column.bottom}px ${column.left - box.left}px)`;
    const whole = "inset(0px 0px 0px 0px)";
    const timing = { duration: fullPageTime, easing };
    const pageLeft = page.getBoundingClientRect().left;
    const reading = parseFloat(getComputedStyle(element).getPropertyValue("--evaluation-reading")) || 760;
    const middle = box.left + Math.max(0, (box.width - reading) / 2);
    if (layout === "full") {
      // From where the page stood in the column to the middle, coming into view as the panel opens out.
      const from = shift + column.left - pageLeft;
      moving.current = [
        element.animate([{ clipPath: now?.clip ?? clipped }, { clipPath: whole }], timing),
        page.animate(now
          ? [{ transform: `translateX(${from}px)`, opacity: now.opacity }, { transform: "none", opacity: 1 }]
          : [{ transform: `translateX(${from}px)`, opacity: 0 }, { opacity: 1, offset: 0.7 }, { transform: "none", opacity: 1 }],
        timing),
      ];
      return;
    }
    // From the middle back to its place in the column, where it is laid out once the movement ends.
    const from = shift + middle - pageLeft;
    const closing = element.animate([{ clipPath: now?.clip ?? whole }, { clipPath: clipped }], { ...timing, fill: "forwards" });
    moving.current = [closing, page.animate([{ transform: `translateX(${from}px)`, opacity: now?.opacity ?? 1 },
      { transform: "none", opacity: 1 }], timing)];
    closing.onfinish = () => setShrinking(false);
  }, [layout]);

  return (
    <div ref={setRefs} className="review-evaluation-side" hidden={hidden} data-place={layout}
      onScroll={() => { if (panel.current) anchor.current = pinned.current?.anchor ?? topBlock(panel.current); }}
      onWheel={() => { pinned.current = null; }} onPointerDown={() => { pinned.current = null; }}
      onKeyDown={event => {
        // Esc brings the page back beside the map, unless something in it used the key.
        if (event.key !== "Escape" || event.defaultPrevented || !full) return;
        event.preventDefault();
        leaveFull();
      }}>
      {children}
    </div>
  );
}
