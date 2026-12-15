import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { MAP_SIZE } from "../../map/projection";
import { CameraIcon } from "./PartCamera";
import { mapSquare, partOf, screenBox, type Square } from "./snapshotParts";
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
}

type Point = { x: number; y: number };
type Drag = { square: Square; from: Point; to: Point };

export const MAP_LABEL = "Map: click for all of it, or drag a box";

/** The map's square as the outline frames it, as on the board, or the whole map section when no map is drawn. */
function mapOutline(area: HTMLElement | null): Rect | null {
  const square = mapSquare(area);
  if (square) return { left: square.left, top: square.top, right: square.right, bottom: square.bottom };
  const box = area?.getBoundingClientRect();
  return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : null;
}
export const PICK_HINT = "Click a part or the map to save it, or drag a box on the map. Esc to cancel.";
const KEYS_HINT = "Tab and Shift Tab go through the map and the parts, Enter saves the one outlined.";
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
export function SnapshotPicker({ mapArea, review, take, cancel, problem = null }: SnapshotPickerProps) {
  const [shown, setShown] = useState<{ rect: Rect; label: string } | null>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  // What a screen reader hears when Tab moves the outline. The pointer moves the outline without a word.
  const [announced, setAnnounced] = useState("");
  // The hint sits in the top bar, in the middle of the screen. Nothing there can be picked, so it never hides a part,
  // the review tabs or what the map says (a thin-heat warning, its legend) while the coach picks.
  const hint: CSSProperties = { left: "50%", top: 4 };
  const hintBox = useRef<HTMLDivElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const keysId = useId();
  const dragging = useRef<Drag | null>(null);
  // Where the keyboard is: the map (0), a part (1 and up, in `partsOn` order) or the Cancel button (after the parts).
  const stop = useRef(0);
  const latest = useRef({ mapArea, review, take, cancel });

  useLayoutEffect(() => {
    latest.current = { mapArea, review, take, cancel };
  });

  // The keyboard starts on the map, outlined.
  useLayoutEffect(() => {
    const hole = mapOutline(latest.current.mapArea());
    hintBox.current?.focus({ preventScroll: true });
    if (hole && hole.right > hole.left) setShown({ rect: hole, label: MAP_LABEL });
  }, []);

  // Said once the live region is on the page, so a screen reader hears it after the dialog's own name.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (stop.current === 0 && mapOutline(latest.current.mapArea())) setAnnounced(`Outlined: ${MAP_LABEL}`);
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

    function point(event: PointerEvent) {
      const active = dragging.current;
      if (active) {
        setDrag({ ...active, to: toBoard(active.square, event.clientX, event.clientY) });
        return;
      }
      if (ui(event.target)) return setShown(null);
      const part = partOf(elementOf(event.target));
      if (part) return setShown({ rect: padded(part.element.getBoundingClientRect(), 4), label: part.label });
      const hole = onMap(event.target) && mapHole();
      setShown(hole ? { rect: hole, label: MAP_LABEL } : null);
    }

    function letGo() {
      const active = dragging.current;
      if (!active) return;
      setDrag(null);
      swallowNextClick();
      const box = dragBox(active.from, active.to);
      if (box) latest.current.take({ part: "map", box }, screenBox(active.square, box), null);
      else latest.current.take({ part: "map" }, active.square, null);
    }

    function press(event: Event) {
      if (ui(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "pointerdown") {
        const square = onMap(event.target);
        if (square && (event as PointerEvent).button === 0 && !partOf(elementOf(event.target))) {
          const from = toBoard(square, (event as PointerEvent).clientX, (event as PointerEvent).clientY);
          setDrag({ square, from, to: from });
          setShown({ rect: mapHole() ?? square, label: MAP_LABEL });
        }
      } else if (event.type === "pointerup") {
        letGo();
      } else if (event.type === "click") {
        const part = partOf(elementOf(event.target));
        if (part) latest.current.take(part.target, part.element.getBoundingClientRect(), part.element);
      }
    }

    // The keyboard's stops: the map, each part, then the Cancel button.
    function show(at: number) {
      const parts = partsOn(latest.current.review());
      const count = parts.length + 2;
      stop.current = ((at % count) + count) % count;
      if (stop.current === count - 1) {
        setShown(null);
        setAnnounced("");
        cancelButton.current?.focus({ preventScroll: true });
        return;
      }
      hintBox.current?.focus({ preventScroll: true });
      if (stop.current === 0) {
        const hole = mapHole();
        setAnnounced(hole ? `Outlined: ${MAP_LABEL}` : "");
        return setShown(hole ? { rect: hole, label: MAP_LABEL } : null);
      }
      const element = parts[stop.current - 1];
      element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      const part = partOf(element);
      setAnnounced(part ? `Outlined: ${part.label}` : "");
      if (part) setShown({ rect: padded(element.getBoundingClientRect(), 4), label: part.label });
    }

    function takeStop() {
      if (stop.current === 0) {
        const square = mapSquare(latest.current.mapArea());
        if (square) latest.current.take({ part: "map" }, square, null);
        return;
      }
      const part = partOf(partsOn(latest.current.review())[stop.current - 1] ?? null);
      if (part) latest.current.take(part.target, part.element.getBoundingClientRect(), part.element);
    }

    function keys(event: KeyboardEvent) {
      const onButton = event.target instanceof Element && Boolean(event.target.closest("button"));
      if (event.key === "Tab") show(stop.current + (event.shiftKey ? -1 : 1));
      else if ((event.key === "Enter" || event.key === " ") && !onButton) takeStop();
      else if (event.key === "Escape") latest.current.cancel();
      else return;
      event.preventDefault();
      event.stopPropagation();
    }

    const lost = () => setDrag(null);
    document.addEventListener("pointermove", point, true);
    document.addEventListener("pointercancel", lost, true);
    for (const type of blocked) document.addEventListener(type, press, true);
    document.addEventListener("keydown", keys, true);
    document.body.classList.add("is-snapshot-picking");
    return () => {
      document.removeEventListener("pointermove", point, true);
      document.removeEventListener("pointercancel", lost, true);
      for (const type of blocked) document.removeEventListener(type, press, true);
      document.removeEventListener("keydown", keys, true);
      document.body.classList.remove("is-snapshot-picking");
    };
  }, []);

  const hole = shown?.rect ?? drag?.square;
  const box = drag && screenBox(drag.square, boxBetween(drag.from, drag.to));
  const label = drag ? MAP_LABEL : shown?.label;
  // The name sits above the outline's top-left corner, as on the board, unless that is off the top of the window.
  const inside = Boolean(hole && hole.top < 28);

  return (
    <>
      <div className="snapshot-dim" aria-hidden="true">
        <div className={`snapshot-outline${hole ? " is-on" : ""}${inside ? " is-inside" : ""}`}
          data-label={label ?? ""}
          style={hole ? { left: hole.left, top: hole.top, width: hole.right - hole.left, height: hole.bottom - hole.top }
            : undefined} />
        {box && <div className="snapshot-box"
          style={{ left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top }} />}
      </div>
      <div ref={hintBox} className="snapshot-hint" role="dialog" aria-modal="true" aria-label="Pick a part for a snapshot"
        aria-describedby={keysId} tabIndex={-1} data-snapshot-ui data-problem={problem ? "" : undefined} style={hint}>
        <CameraIcon />
        <span role="status">{problem ?? PICK_HINT}</span>
        <span id={keysId} className="sr-only">{label ? `${label}. ` : ""}{KEYS_HINT}</span>
        <span className="snapshot-announce sr-only" aria-live="polite" aria-atomic="true">{announced}</span>
        <button ref={cancelButton} type="button" onClick={cancel}>Cancel</button>
      </div>
    </>
  );
}
