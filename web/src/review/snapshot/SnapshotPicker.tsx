import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { MAP_SIZE } from "../../map/projection";
import { CameraIcon } from "./PartCamera";
import { spotBox } from "../ask/highlight";
import { mapInSight, mapSquare, partOf, screenBox, type Square } from "./snapshotParts";
import { dragBox, type PartTarget, type Rect } from "./snapshotView";

interface SnapshotPickerProps {
  /** The map section of the review. A click there takes the map, a drag a box on it. */
  mapArea: () => HTMLElement | null;
  /** The review, whose parts the Tab key goes through. */
  review: () => HTMLElement | null;
  /** Takes what was picked, with where it is on screen, so the note can sit beside it. */
  take: (target: PartTarget, anchor: Rect, part: Element | null) => void;
  cancel: () => void;
  /** Why the last pick could not be taken, in plain words, or null. */
  problem?: string | null;
  /**
   * What the pick is for: a snapshot (the camera), or a highlight to ask little homie about (the pencil). The pencil
   * picks as on the board: the screen is not dimmed, a click on the map highlights the spot around it, and the hint
   * sits at the top of the map.
   */
  mode?: "snapshot" | "highlight";
}

type Point = { x: number; y: number };

/** The line pencil of the board's highlight bar. */
function PencilIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M4 16l1-4.2L13.6 3.2a1.6 1.6 0 0 1 2.3 0l.9.9a1.6 1.6 0 0 1 0 2.3L8.2 15z" fill="none" stroke="currentColor"
        strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M11.8 5l3.2 3.2" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}
type Drag = { pointerId: number; square: Square; from: Point; to: Point };

export const MAP_LABEL = "Map: click for all of it, or drag a box";

/**
 * The map's square as the outline frames it, as on the board, or the whole map section when no map is drawn. Zoomed in,
 * it frames the part of the map in sight.
 */
function mapOutline(area: HTMLElement | null): Rect | null {
  const square = mapInSight(area);
  if (square) return { left: square.left, top: square.top, right: square.right, bottom: square.bottom };
  const box = area?.getBoundingClientRect();
  return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : null;
}
export const PICK_HINT = "Click a part, or drag a box on the map";
export const HIGHLIGHT_HINT = "Drag a box on the map, or click a block";
/** The map's name while highlighting. Only the keyboard outlines the map, and Enter highlights all of it. */
export const HIGHLIGHT_MAP_LABEL = "Whole map";
const KEYS_HINT = {
  snapshot: "Tab and Shift Tab go through the map and the parts, Enter saves the one outlined.",
  highlight: "Tab and Shift Tab go through the map and the parts, Enter highlights the one outlined.",
};
// The pointer and mouse events that would reach the review underneath while picking.
const blocked = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "auxclick"];

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

/** A point on screen as board units, kept on the board. */
function toBoard(square: Square, x: number, y: number): Point {
  return {
    x: clamp(((x - square.left) / square.size) * MAP_SIZE, 0, MAP_SIZE),
    y: clamp(((y - square.top) / square.size) * MAP_SIZE, 0, MAP_SIZE),
  };
}

function boxBetween(a: Point, b: Point) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

const padded = (rect: Rect, by: number): Rect =>
  ({ left: rect.left - by, top: rect.top - by, right: rect.right + by, bottom: rect.bottom + by });

// The click that follows letting go of a drag must not reach the map once picking has ended.
function swallowNextClick() {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => document.removeEventListener("click", swallow, { capture: true }), 0);
}

// The parts of the review the keyboard can take, after the map: each part on screen, in the order they are read.
function partsOn(review: HTMLElement | null): Element[] {
  return [...review?.querySelectorAll("[data-snapshot-part]") ?? []].filter((part) => {
    const box = part.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && !part.closest("[inert]");
  });
}

/**
 * Picking a part with the camera. The screen dims, and the part under the pointer shows through with an outline and
 * its name. Parts can hold smaller parts (a team's buy holds its players' rows): the smallest part under the pointer is
 * the one outlined and taken. A click takes that part, a click on the map takes the whole map and a drag on it takes a
 * box. From the keyboard, Tab goes through the map and the parts, Enter takes the one outlined. Escape, or Cancel,
 * stops picking. Nothing else on the screen takes a click or the keyboard until picking ends. The map's name sits
 * inside the map, so it never covers the tabs or the controls around it.
 */
export function SnapshotPicker({ mapArea, review, take, cancel, problem = null, mode = "snapshot" }: SnapshotPickerProps) {
  const highlighting = mode === "highlight";
  const mapLabel = highlighting ? HIGHLIGHT_MAP_LABEL : MAP_LABEL;
  const [shown, setShown] = useState<{ rect: Rect; label: string } | null>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  // What a screen reader hears when Tab moves the outline. The pointer moves the outline without a word.
  const [announced, setAnnounced] = useState("");
  // The camera's hint sits in the top bar, in the middle of the screen. Nothing there can be picked, so it never hides
  // a part, the review tabs or what the map says (a thin-heat warning, its legend) while the coach picks. The pencil's
  // hint sits at the top of the map, as on the board, and follows it when the window changes size.
  const [mapTop, setMapTop] = useState<{ left: number; top: number } | null>(null);
  const hint: CSSProperties = highlighting && mapTop ? mapTop : { left: "50%", top: 4 };
  const hintBox = useRef<HTMLDivElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const keysId = useId();
  const dragging = useRef<Drag | null>(null);
  // What is outlined: the map, a part or the Cancel button. The pointer and the keyboard share it, so Enter takes what
  // is outlined and Tab goes on from there, even when parts come or go meanwhile (an answer arrives).
  const outlined = useRef<Element | "map" | "cancel">("map");
  // The pointer is over nothing that can be picked, so nothing is outlined and Enter takes nothing.
  const offParts = useRef(false);
  const latest = useRef({ mapArea, review, take, cancel, mapLabel, highlighting });

  useLayoutEffect(() => {
    latest.current = { mapArea, review, take, cancel, mapLabel, highlighting };
  });

  // The keyboard starts on the map, outlined.
  useLayoutEffect(() => {
    const hole = mapOutline(latest.current.mapArea());
    hintBox.current?.focus({ preventScroll: true });
    if (hole && hole.right > hole.left) setShown({ rect: hole, label: latest.current.mapLabel });
  }, []);

  useLayoutEffect(() => {
    if (!highlighting) return;
    const place = () => {
      const box = latest.current.mapArea()?.getBoundingClientRect();
      setMapTop(box?.width ? { left: box.left + box.width / 2, top: box.top + 4 } : null);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [highlighting]);

  // Said once the live region is on the page, so a screen reader hears it after the dialog's own name.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (outlined.current === "map" && mapOutline(latest.current.mapArea())) setAnnounced(`Outlined: ${latest.current.mapLabel}`);
    }, 100);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const setDrag = (next: Drag | null) => {
      dragging.current = next;
      setDragState(next);
    };
    const ui = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest("[data-snapshot-ui]"));
    const elementOf = (target: EventTarget | null) => target instanceof Element ? target : null;
    const onMap = (target: EventTarget | null) => {
      const area = latest.current.mapArea();
      return target instanceof Node && area?.contains(target) ? mapSquare(area) : null;
    };
    // The map shows through, as the part a click takes.
    const mapHole = () => mapOutline(latest.current.mapArea());

    // The part outlined, or the same part drawn again in its place.
    function outlinedPart() {
      const at = outlined.current;
      if (typeof at === "string") return null;
      if (at.isConnected) return partOf(at);
      const same = (part: Element) => ["data-snapshot-part", "data-snapshot-label"]
        .every((name) => part.getAttribute(name) === at.getAttribute(name));
      return partOf(partsOn(latest.current.review()).find(same) ?? null);
    }

    // The map moved or changed size under a drag since it began (the person followed zoomed, or the page scrolled):
    // the same spot on screen is now another spot on the map, so the box would take ground it isn't drawn over.
    function mapMoved({ square }: Drag) {
      const now = mapSquare(latest.current.mapArea());
      return !now || [now.left - square.left, now.top - square.top, now.size - square.size].some((change) => Math.abs(change) > .5);
    }

    function point(event: PointerEvent) {
      const active = dragging.current;
      if (active) {
        if (event.pointerId !== active.pointerId) return;
        // The drag ends without taking anything, and picking goes on.
        if (mapMoved(active)) {
          setDrag(null);
          return setShown(latest.current.highlighting ? null : { rect: mapHole() ?? active.square, label: MAP_LABEL });
        }
        setDrag({ ...active, to: toBoard(active.square, event.clientX, event.clientY) });
        return;
      }
      const part = ui(event.target) ? null : partOf(elementOf(event.target));
      if (part) {
        outlined.current = part.element;
        offParts.current = false;
        return setShown({ rect: padded(part.element.getBoundingClientRect(), 4), label: part.label });
      }
      // The pencil outlines only the blocks, as on the board: on the map the coach drags a box or clicks a spot.
      const hole = !ui(event.target) && !latest.current.highlighting && onMap(event.target) && mapHole();
      if (hole) outlined.current = "map";
      offParts.current = !hole;
      setShown(hole ? { rect: hole, label: MAP_LABEL } : null);
    }

    function letGo(event: PointerEvent) {
      const active = dragging.current;
      if (!active || event.pointerId !== active.pointerId) return;
      setDrag(null);
      swallowNextClick();
      if (mapMoved(active)) return;
      // A click takes the whole map for a snapshot, and highlights the spot around it for a question.
      const end = toBoard(active.square, event.clientX, event.clientY);
      const box = dragBox(active.from, end) ?? (latest.current.highlighting ? spotBox(active.from) : null);
      if (box) latest.current.take({ part: "map", box }, screenBox(active.square, box), null);
      else latest.current.take({ part: "map" }, mapOutline(latest.current.mapArea()) ?? active.square, null);
    }

    function press(event: Event) {
      if (ui(event.target)) {
        // A drag ends wherever it is let go, also over the hint.
        if (event.type === "pointerup") letGo(event as PointerEvent);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "pointerdown") {
        const { button, pointerId, pointerType, isPrimary, clientX, clientY } = event as PointerEvent;
        if (button !== 0 || dragging.current) return;
        if (pointerType === "touch" && (!isPrimary || !elementOf(event.target)?.closest(".map-board"))) return;
        const square = onMap(event.target);
        if (square && !partOf(elementOf(event.target))) {
          const from = toBoard(square, clientX, clientY);
          setDrag({ pointerId, square, from, to: from });
          setShown(latest.current.highlighting ? null : { rect: mapHole() ?? square, label: MAP_LABEL });
        }
      } else if (event.type === "pointerup") {
        letGo(event as PointerEvent);
      } else if (event.type === "click") {
        const part = partOf(elementOf(event.target));
        if (part) latest.current.take(part.target, part.element.getBoundingClientRect(), part.element);
      }
    }

    // The keyboard's stops: the map, each part, then the Cancel button. `step` is 1 for the next one, -1 for the last.
    function show(step: number) {
      const parts = partsOn(latest.current.review());
      const count = parts.length + 2;
      const part = outlinedPart();
      const from = outlined.current === "cancel" ? count - 1 : part ? parts.indexOf(part.element) + 1 : 0;
      const stop = (((from + step) % count) + count) % count;
      offParts.current = false;
      if (stop === count - 1) {
        outlined.current = "cancel";
        setShown(null);
        setAnnounced("");
        cancelButton.current?.focus({ preventScroll: true });
        return;
      }
      hintBox.current?.focus({ preventScroll: true });
      if (stop === 0) {
        outlined.current = "map";
        const hole = mapHole();
        const { mapLabel: label } = latest.current;
        setAnnounced(hole ? `Outlined: ${label}` : "");
        return setShown(hole ? { rect: hole, label } : null);
      }
      const element = parts[stop - 1];
      outlined.current = element;
      element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      const next = partOf(element);
      setAnnounced(next ? `Outlined: ${next.label}` : "");
      if (next) setShown({ rect: padded(element.getBoundingClientRect(), 4), label: next.label });
    }

    // The page moves under the outline when the window changes size or something scrolls. A part that is gone for good
    // (the person followed shows another team) gives the outline back to the map, as when picking began.
    function follow() {
      if (dragging.current || offParts.current) return;
      const part = outlinedPart();
      const { mapLabel } = latest.current;
      if (!part && typeof outlined.current !== "string") {
        outlined.current = "map";
        setAnnounced(mapHole() ? `Outlined: ${mapLabel}` : "");
      }
      const rect = part ? padded(part.element.getBoundingClientRect(), 4) : outlined.current === "map" ? mapHole() : null;
      const label = part?.label ?? mapLabel;
      setShown((now) => !now || !rect ? now
        : now.label === label && (["left", "top", "right", "bottom"] as const).every((side) => now.rect[side] === rect[side])
          ? now : { rect, label });
    }

    function takeStop() {
      if (offParts.current) return;
      if (outlined.current === "map") {
        const square = mapOutline(latest.current.mapArea());
        if (square && mapSquare(latest.current.mapArea())) latest.current.take({ part: "map" }, square, null);
        return;
      }
      const part = outlinedPart();
      if (part) latest.current.take(part.target, part.element.getBoundingClientRect(), part.element);
    }

    function keys(event: KeyboardEvent) {
      const onButton = event.target instanceof Element && Boolean(event.target.closest("button"));
      if (event.key === "Tab") show(event.shiftKey ? -1 : 1);
      else if ((event.key === "Enter" || event.key === " ") && !onButton) takeStop();
      else if (event.key === "Escape") latest.current.cancel();
      else return;
      event.preventDefault();
      event.stopPropagation();
    }

    const lost = (event: PointerEvent) => {
      if (dragging.current?.pointerId === event.pointerId) setDrag(null);
    };
    document.addEventListener("pointermove", point, true);
    document.addEventListener("pointercancel", lost, true);
    for (const type of blocked) document.addEventListener(type, press, true);
    document.addEventListener("keydown", keys, true);
    window.addEventListener("resize", follow);
    document.addEventListener("scroll", follow, true);
    // The bars above the review can wrap a moment after the window changes, which moves and resizes the review again.
    const layout = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(follow);
    const around = latest.current.review();
    if (around) layout?.observe(around);
    // Parts come and go as the review changes under the picker.
    const parts = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(follow);
    if (around) parts?.observe(around, { childList: true, subtree: true, attributeFilter: ["data-snapshot-part", "data-snapshot-label"] });
    const picking = latest.current.highlighting ? "is-highlighting" : "is-snapshot-picking";
    document.body.classList.add(picking);
    return () => {
      document.removeEventListener("pointermove", point, true);
      document.removeEventListener("pointercancel", lost, true);
      for (const type of blocked) document.removeEventListener(type, press, true);
      document.removeEventListener("keydown", keys, true);
      window.removeEventListener("resize", follow);
      document.removeEventListener("scroll", follow, true);
      layout?.disconnect();
      parts?.disconnect();
      document.body.classList.remove(picking);
    };
  }, []);

  const hole = shown?.rect ?? (highlighting ? undefined : drag && (mapOutline(mapArea()) ?? drag.square));
  const box = drag && screenBox(drag.square, boxBetween(drag.from, drag.to));
  const label = drag ? (highlighting ? undefined : MAP_LABEL) : shown?.label;
  // The name sits above the outline's top-left corner, as on the board, unless that is off the top of the window.
  const inside = Boolean(hole && hole.top < 28);

  return (
    <>
      <div className="snapshot-dim" data-mode={mode} aria-hidden="true">
        <div className={`snapshot-outline${hole ? " is-on" : ""}${inside ? " is-inside" : ""}`}
          data-label={label ?? ""}
          style={hole ? { left: hole.left, top: hole.top, width: hole.right - hole.left, height: hole.bottom - hole.top }
            : undefined} />
        {box && <div className="snapshot-box"
          style={{ left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top }} />}
      </div>
      <div ref={hintBox} className="snapshot-hint" role="dialog" aria-modal="true" data-mode={mode}
        aria-label={highlighting ? "Highlight something to ask about" : "Pick a part for a snapshot"}
        aria-describedby={keysId} tabIndex={-1} data-snapshot-ui data-problem={problem ? "" : undefined} style={hint}>
        {highlighting ? <PencilIcon /> : <CameraIcon />}
        <span role="status">{problem ?? (highlighting ? HIGHLIGHT_HINT : PICK_HINT)}</span>
        {highlighting && <kbd aria-hidden="true">Esc</kbd>}
        <span id={keysId} className="sr-only">{label ? `${label}. ` : ""}{KEYS_HINT[mode]}</span>
        <span className="snapshot-announce sr-only" aria-live="polite" aria-atomic="true">{announced}</span>
        <button ref={cancelButton} type="button" onClick={cancel}>Cancel</button>
      </div>
    </>
  );
}
