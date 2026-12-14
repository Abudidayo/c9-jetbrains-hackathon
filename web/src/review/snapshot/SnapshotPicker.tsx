import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { MAP_SIZE } from "../../map/projection";
import { CameraIcon } from "./PartCamera";
import { mapSquare, partOf, screenBox, type Square } from "./snapshotParts";
import { dragBox, type PartTarget, type Rect } from "./snapshotView";
import { useFocusTrap } from "./useFocusTrap";

// The hint's height in snapshot.css.
const HINT_HEIGHT = 44;

interface SnapshotPickerProps {
  /** The map section of the review. A click there takes the map, a drag a box on it. */
  mapArea: () => HTMLElement | null;
  /** Takes what was picked, with where it is on screen, so the note can sit beside it. */
  take: (target: PartTarget, anchor: Rect, part: Element | null) => void;
  cancel: () => void;
  /** Why the last pick could not be taken, in plain words, or null. */
  problem?: string | null;
}

type Point = { x: number; y: number };
type Drag = { square: Square; from: Point; to: Point };

export const MAP_LABEL = "Map: click for all of it, or drag a box";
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

/**
 * Picking a part with the camera. The screen dims, and the part under the pointer shows through with an outline and
 * its name. A click takes that part, a click on the map takes the whole map and a drag on it takes a box. Escape, or
 * Cancel, stops picking. Nothing else on the screen takes a click or the keyboard until picking ends. The map's name
 * sits inside the map, so it never covers the tabs or the controls around it.
 */
export function SnapshotPicker({ mapArea, take, cancel, problem = null }: SnapshotPickerProps) {
  const [shown, setShown] = useState<{ rect: Rect; label: string } | null>(null);
  const [drag, setDragState] = useState<Drag | null>(null);
  const [hint, setHint] = useState<CSSProperties>({ left: "50%", top: 120 });
  const wholeMap = useRef<HTMLButtonElement>(null);
  const hintBox = useRef<HTMLDivElement>(null);
  useFocusTrap(hintBox);
  const dragging = useRef<Drag | null>(null);
  const latest = useRef({ mapArea, take, cancel });

  useLayoutEffect(() => {
    latest.current = { mapArea, take, cancel };
  });

  // The hint sits just above the map, in the middle, over the dimmed tab row, so it never hides what the map says
  // (a thin-heat warning, its legend) while the coach picks. The keyboard starts on its first button.
  useLayoutEffect(() => {
    const area = latest.current.mapArea()?.getBoundingClientRect();
    if (area?.width) setHint({ left: area.left + area.width / 2, top: Math.max(8, area.top - HINT_HEIGHT - 4) });
    wholeMap.current?.focus({ preventScroll: true });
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
    // The whole map section shows through, as the part a click takes.
    const mapHole = (): Rect | null => {
      const box = latest.current.mapArea()?.getBoundingClientRect();
      return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : null;
    };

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

    function keys(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.cancel();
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
  const inside = Boolean(hole && (label === MAP_LABEL || hole.top < 28));

  return (
    <>
      <div className="snapshot-dim" aria-hidden="true">
        <div className={`snapshot-outline${hole ? " is-on" : ""}${inside ? " is-inside" : ""}${label === MAP_LABEL ? " is-map" : ""}`}
          data-label={label ?? ""}
          style={hole ? { left: hole.left, top: hole.top, width: hole.right - hole.left, height: hole.bottom - hole.top }
            : undefined} />
        {box && <div className="snapshot-box"
          style={{ left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top }} />}
      </div>
      <div ref={hintBox} className="snapshot-hint" role="dialog" aria-modal="true" aria-label="Pick a part for a snapshot"
        data-snapshot-ui data-problem={problem ? "" : undefined} style={hint}>
        <CameraIcon />
        <span role="status">{problem ?? "Click a highlighted part to save it, or drag a box on the map. Esc to cancel."}</span>
        <button ref={wholeMap} type="button" onClick={() => {
          const square = mapSquare(mapArea());
          if (square) take({ part: "map" }, square, null);
        }}>Whole map</button>
        <button type="button" onClick={cancel}>Cancel</button>
      </div>
    </>
  );
}
