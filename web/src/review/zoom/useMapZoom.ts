import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent,
  type RefObject } from "react";
import {
  createZoomStore, isZoomed, keepInRange, moveBy, WHOLE_MAP, ZOOM_STEP, zoomAt, type ScreenSize, type ZoomStore,
  type ZoomView,
} from "../../map/zoom";
import { typingFields } from "../draw/useDrawingEditor";

// A drag shorter than this, in pixels, is a click: the map stays where it is.
const DRAG_START = 4;
// A wheel's line or page, in pixels, for the browsers that count the wheel that way.
const LINE = 16;
const PAGE = 400;
// How far one pixel of wheel zooms: a mouse wheel's notch (about 100 pixels) zooms by about a fifth, and a trackpad's
// pinch (the browser's ctrl+wheel, a few pixels at a time) follows the fingers.
const WHEEL_RATE = .002;
const PINCH_RATE = .01;
// One event never zooms by more than this, so a fast wheel never jumps.
const MOST_PER_EVENT = 1.6;
const ANIMATION_MS = 180;
const NARROW = "(max-width: 760px)";

type Point = { x: number; y: number };
type Board = { element: SVGSVGElement; size: ScreenSize; at: (clientX: number, clientY: number) => Point };
type Pan = { pointerId: number; last: Point; start: Point; moving: boolean };

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
// On the narrow stacked layout the page scrolls, so a plain wheel and one finger scroll it; only a pinch zooms.
const narrow = () => window.matchMedia?.(NARROW)?.matches ?? false;
const picking = () => document.body.classList.contains("is-snapshot-picking") || document.body.classList.contains("is-highlighting");

/** Whether `target` is in a box over the map that scrolls by itself, such as the list of a stack's uses. */
function inScrollingBox(target: EventTarget | null, stage: HTMLElement) {
  for (let box = target instanceof Element ? target : null; box && box !== stage; box = box.parentElement) {
    if (box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY)) return true;
  }
  return false;
}

/** The live map's board in the stage, with its size and a way to turn a point on screen into a point in its box. */
function boardIn(stage: HTMLElement | null): Board | null {
  const element = stage?.querySelector<SVGSVGElement>(".map-board");
  const box = element?.getBoundingClientRect();
  if (!element || !box?.width || !box.height) return null;
  return { element, size: { width: box.width, height: box.height }, at: (x, y) => ({ x: x - box.left, y: y - box.top }) };
}

function swallowNextClick() {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => document.removeEventListener("click", swallow, { capture: true }), 0);
}

/**
 * The live map's zoom for one game's review (D-067): the wheel, a trackpad or touch pinch, the keys `+`, `-` and `0`, the
 * buttons, and dragging the map while zoomed. Only the map's content zooms; every control stays where it is. The zoom
 * is kept in a store, so a change draws the map again without drawing the review again.
 *
 * `freeDrag` says whether a drag on an empty spot moves the map (the Move tool). With a drawing tool, holding Space or
 * the middle button moves it.
 */
export function useMapZoom(stage: RefObject<HTMLElement | null>, freeDrag: boolean) {
  const [store] = useState<ZoomStore>(() => createZoomStore());
  const [zoomed, setZoomed] = useState(false);
  const [panning, setPanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const pan = useRef<Pan | null>(null);
  const armed = useRef<Pan | null>(null);
  const animation = useRef(0);
  // Where a glide is going, so a second press while it runs goes on from there.
  const heading = useRef<ZoomView | null>(null);
  // Space held, and whether the map was moved while it was: a tap of Space still plays and pauses.
  const space = useRef({ down: false, moved: false });

  useEffect(() => store.subscribe(() => setZoomed(isZoomed(store.get()))), [store]);

  function stop() {
    cancelAnimationFrame(animation.current);
    animation.current = 0;
    heading.current = null;
  }

  /** Goes to `target` smoothly, or at once for a coach who asked for less motion. */
  function glideTo(target: (board: Board, from: ZoomView) => ZoomView) {
    const board = boardIn(stage.current);
    if (!board) return;
    const base = heading.current ?? store.get();
    stop();
    const from = keepInRange(store.get(), board.size);
    const to = keepInRange(target(board, base), board.size);
    if (reducedMotion()) return store.set(to);
    heading.current = to;
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / ANIMATION_MS);
      const eased = 1 - (1 - t) ** 3;
      store.set(keepInRange({
        zoom: Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * eased),
        x: from.x + (to.x - from.x) * eased,
        y: from.y + (to.y - from.y) * eased,
      }, board.size));
      if (t < 1) animation.current = requestAnimationFrame(step);
      else stop();
    };
    animation.current = requestAnimationFrame(step);
  }

  const zoomIn = () => glideTo((board, from) => zoomAt(from, board.size, ZOOM_STEP));
  const zoomOut = () => glideTo((board, from) => zoomAt(from, board.size, 1 / ZOOM_STEP));
  const wholeMap = () => glideTo(() => WHOLE_MAP);

  // The latest of the things the listeners read, so they are added once.
  const latest = useRef({ freeDrag });
  useEffect(() => {
    latest.current = { freeDrag };
  });

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    // Wheel steps that arrive within one frame are added up and drawn once.
    let wheel: { factor: number; at: Point } | null = null;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const board = boardIn(stage.current);
      if (!wheel || !board) return;
      store.set(zoomAt(store.get(), board.size, wheel.factor, wheel.at));
      wheel = null;
    };
    function onWheel(event: WheelEvent) {
      // A plain wheel over a list that scrolls scrolls the list. A pinch still zooms the map.
      if (picking() || (!event.ctrlKey && (narrow() || inScrollingBox(event.target, element!)))) return;
      const board = boardIn(stage.current);
      if (!board) return;
      event.preventDefault();
      stop();
      const pixels = event.deltaY * (event.deltaMode === 1 ? LINE : event.deltaMode === 2 ? PAGE : 1);
      const factor = Math.min(MOST_PER_EVENT, Math.max(1 / MOST_PER_EVENT,
        Math.exp(-pixels * (event.ctrlKey ? PINCH_RATE : WHEEL_RATE))));
      wheel = { factor: (wheel?.factor ?? 1) * factor, at: board.at(event.clientX, event.clientY) };
      frame ||= requestAnimationFrame(apply);
    }

    // Two fingers on a touch screen: the map zooms with their spread and moves with their middle. One finger is left
    // to the page (it scrolls on the narrow layout) or to the map's own drag.
    let pinch: { start: ZoomView; spread: number; middle: Point } | null = null;
    const spreadOf = (touches: TouchList) =>
      Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    const middleOf = (touches: TouchList) =>
      ({ x: (touches[0].clientX + touches[1].clientX) / 2, y: (touches[0].clientY + touches[1].clientY) / 2 });
    function onTouchStart(event: TouchEvent) {
      if (event.touches.length !== 2 || picking()) return;
      const spread = spreadOf(event.touches);
      if (!spread) return;
      stop();
      pan.current = null;
      armed.current = null;
      setPanning(false);
      pinch = { start: store.get(), spread, middle: middleOf(event.touches) };
    }
    function onTouchMove(event: TouchEvent) {
      if (!pinch || event.touches.length !== 2) return;
      const board = boardIn(stage.current);
      if (!board) return;
      event.preventDefault();
      const middle = middleOf(event.touches);
      const zoomed = zoomAt(pinch.start, board.size, spreadOf(event.touches) / pinch.spread, board.at(pinch.middle.x, pinch.middle.y));
      store.set(moveBy(zoomed, board.size, middle.x - pinch.middle.x, middle.y - pinch.middle.y));
    }
    function onTouchEnd(event: TouchEvent) {
      if (event.touches.length < 2) pinch = null;
    }

    // Safari's trackpad pinch comes as gestures, not as ctrl+wheel.
    let gesture: { scale: number; at: Point } | null = null;
    function onGestureStart(event: Event) {
      const board = boardIn(stage.current);
      const { clientX, clientY } = event as MouseEvent;
      if (!board || picking()) return;
      event.preventDefault();
      gesture = { scale: 1, at: board.at(clientX, clientY) };
    }
    function onGestureChange(event: Event) {
      const board = boardIn(stage.current);
      const scale = (event as Event & { scale?: number }).scale;
      if (!gesture || !board || !scale) return;
      event.preventDefault();
      store.set(zoomAt(store.get(), board.size, scale / gesture.scale, gesture.at));
      gesture.scale = scale;
    }
    const onGestureEnd = () => { gesture = null; };

    element.addEventListener("wheel", onWheel, { passive: false });
    element.addEventListener("touchstart", onTouchStart, { passive: true });
    element.addEventListener("touchmove", onTouchMove, { passive: false });
    element.addEventListener("touchend", onTouchEnd);
    element.addEventListener("touchcancel", onTouchEnd);
    element.addEventListener("gesturestart", onGestureStart);
    element.addEventListener("gesturechange", onGestureChange);
    element.addEventListener("gestureend", onGestureEnd);
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchstart", onTouchStart);
      element.removeEventListener("touchmove", onTouchMove);
      element.removeEventListener("touchend", onTouchEnd);
      element.removeEventListener("touchcancel", onTouchEnd);
      element.removeEventListener("gesturestart", onGestureStart);
      element.removeEventListener("gesturechange", onGestureChange);
      element.removeEventListener("gestureend", onGestureEnd);
    };
  }, [stage, store]);

  // Space is held to move the map with a drawing tool.
  useEffect(() => {
    const typing = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest(typingFields));
    function down(event: KeyboardEvent) {
      if (event.key !== " " || event.repeat || typing(event.target)) return;
      space.current = { down: true, moved: false };
      setSpaceHeld(true);
    }
    function up(event: KeyboardEvent) {
      if (event.key !== " ") return;
      space.current.down = false;
      setSpaceHeld(false);
    }
    const lost = () => {
      space.current.down = false;
      setSpaceHeld(false);
    };
    document.addEventListener("keydown", down, true);
    document.addEventListener("keyup", up, true);
    window.addEventListener("blur", lost);
    return () => {
      document.removeEventListener("keydown", down, true);
      document.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", lost);
    };
  }, []);

  useEffect(() => stop, []);

  function beginPan(event: ReactPointerEvent<HTMLElement>, moving: boolean) {
    const at = { x: event.clientX, y: event.clientY };
    const next = { pointerId: event.pointerId, last: at, start: at, moving };
    if (moving) {
      stop();
      pan.current = next;
      stage.current?.setPointerCapture?.(event.pointerId);
      setPanning(true);
    } else {
      armed.current = next;
      // Until the drag starts the pointer isn't held, so a quick drag can leave the map first: it is followed everywhere.
      const follow = (move: PointerEvent) => {
        if (move.pointerId !== next.pointerId) return;
        if (armed.current === next) onPointerMove(move);
        if (armed.current !== next) done();
      };
      const letGo = (up: PointerEvent) => {
        if (up.pointerId !== next.pointerId) return;
        if (armed.current === next) armed.current = null;
        done();
      };
      const done = () => {
        window.removeEventListener("pointermove", follow);
        window.removeEventListener("pointerup", letGo);
        window.removeEventListener("pointercancel", letGo);
      };
      window.addEventListener("pointermove", follow);
      window.addEventListener("pointerup", letGo);
      window.addEventListener("pointercancel", letGo);
    }
  }

  /** Before the map's own layers: the middle button, or the left one with Space held, always moves the map. */
  function onPointerDownCapture(event: ReactPointerEvent<HTMLElement>) {
    if (!isZoomed(store.get()) || pan.current) return;
    if (event.button === 1 || (event.button === 0 && space.current.down && event.pointerType !== "touch")) {
      event.preventDefault();
      event.stopPropagation();
      space.current.moved ||= space.current.down;
      beginPan(event, true);
    }
  }

  /** After them: a drag that nothing on the map took (the Move tool on an empty spot) moves the map once it moves. */
  function onPointerDown(event: ReactPointerEvent<HTMLElement>) {
    if (!isZoomed(store.get()) || pan.current || event.defaultPrevented || event.button !== 0 || !latest.current.freeDrag
      || (event.pointerType === "touch" && narrow())) return;
    beginPan(event, false);
  }

  function onPointerMove(event: { pointerId: number; clientX: number; clientY: number }) {
    const waiting = armed.current;
    if (waiting && waiting.pointerId === event.pointerId) {
      if (Math.hypot(event.clientX - waiting.start.x, event.clientY - waiting.start.y) < DRAG_START) return;
      armed.current = null;
      stop();
      pan.current = { ...waiting, moving: true };
      stage.current?.setPointerCapture?.(event.pointerId);
      setPanning(true);
    }
    const active = pan.current;
    const board = boardIn(stage.current);
    if (!active || active.pointerId !== event.pointerId || !board) return;
    store.set(moveBy(store.get(), board.size, event.clientX - active.last.x, event.clientY - active.last.y));
    active.last = { x: event.clientX, y: event.clientY };
  }

  function onPointerEnd(event: ReactPointerEvent<HTMLElement>) {
    if (armed.current?.pointerId === event.pointerId) armed.current = null;
    const active = pan.current;
    if (!active || active.pointerId !== event.pointerId) return;
    pan.current = null;
    setPanning(false);
    // The click that follows letting go must not reach what the drag began on (a mark that opens the Replay).
    if (event.type === "pointerup" && Math.hypot(event.clientX - active.start.x, event.clientY - active.start.y) >= DRAG_START) {
      swallowNextClick();
    }
  }

  /** The zoom keys, when the coach isn't typing: `+` (or `=`) zooms in, `-` zooms out and `0` shows the whole map. */
  function onKeyDown(event: KeyboardEvent | ReactKeyboardEvent) {
    const target = event.target instanceof Element ? event.target : null;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || target?.closest(typingFields)) return false;
    if (event.key === "+" || event.key === "=") zoomIn();
    else if (event.key === "-" || event.key === "_") zoomOut();
    else if (event.key === "0") wholeMap();
    else return false;
    event.preventDefault();
    return true;
  }

  return {
    store, zoomed, zoomIn, zoomOut, wholeMap, onKeyDown,
    /** Space moves the map now (zoomed, with a drawing tool), so a press of it plays or pauses only when let go. */
    spaceMoves: () => isZoomed(store.get()) && !latest.current.freeDrag,
    /** The map was moved while Space was held. */
    spaceMoved: () => space.current.moved,
    stageProps: {
      "data-zoomed": zoomed || undefined,
      "data-free": freeDrag || undefined,
      "data-panning": panning || undefined,
      "data-space": (zoomed && spaceHeld) || undefined,
      onPointerDownCapture, onPointerDown, onPointerMove,
      onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd, onLostPointerCapture: onPointerEnd,
    },
  };
}

export type MapZoom = ReturnType<typeof useMapZoom>;
