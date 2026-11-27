import { useAppStore } from "@/store";
import type { BoardGeometry } from "./boardView";
import { stagePixelsPerGameUnit } from "./boardView";
import type { BoardPointerEvent, BoardPointerTool, BoardTarget } from "./boardPointer";
import { pointerTracker } from "./pointerTracker";
import { screenToLocal, type Point } from "./viewMath";
import { classifyWheel } from "./wheel";

/** Hover hit tests read pixels back from the canvas, so they run at most this often. */
const HOVER_HIT_INTERVAL_MS = 40;

export interface StageInteractionOptions {
  /** The element that receives pointer and wheel input: the Konva stage's container. */
  element: HTMLElement;
  /** The active tool at this moment (called on every event, so a tool switch applies at once). */
  getTool: () => BoardPointerTool | undefined;
  /** The current map, rotation and conversions; null while there is no map. */
  getGeometry: () => BoardGeometry | null;
  /** What item is under a point in stage (screen) coordinates. */
  hitTest: (screen: Point) => BoardTarget | null;
  /** Clock, replaceable in tests. */
  now?: () => number;
}

export interface StageInteraction {
  dispose: () => void;
  /** Space held: drag pans whatever the tool. */
  setSpaceHeld: (held: boolean) => void;
  /** Recompute the cursor after the tool changed. */
  refreshCursor: () => void;
  /** Interrupt the press in progress (tool switch, unmount): the tool that got the press gets `onPointerCancel`. */
  cancelGesture: () => void;
}

type Mode = "idle" | "tool" | "pan" | "pinch" | "released";

/**
 * Turns pointer and wheel input on the stage into view changes and tool events.
 *
 *  - Navigation always belongs to the stage: space + drag, middle button + drag, two-finger touch (pinch + pan), the
 *    wheel (mouse wheel zooms at the cursor, trackpad scroll pans, pinch / ctrl + wheel zooms).
 *  - Everything else goes to the ACTIVE tool only. The primary button's press and its moves and release arrive as
 *    `onPointerDown/Move/Up` with the position already in game coordinates; hover moves arrive as `onPointerMove`
 *    with `buttons: 0`. A tool with `allowsPan` also pans when the press starts on empty map (no item under it).
 *  - A second finger cancels a tool's press (`onPointerCancel`) and starts a pinch.
 * It owns no React state: it reads the store's view and calls its actions, so a gesture re-renders nothing here.
 */
export function createStageInteraction(options: StageInteractionOptions): StageInteraction {
  const { element, getTool, getGeometry, hitTest } = options;
  const now = options.now ?? (() => performance.now());

  let mode: Mode = "idle";
  let activeId = -1;
  let last: Point = { x: 0, y: 0 };
  let spaceHeld = false;
  let alsoPan = false;
  let gestureTool: BoardPointerTool | undefined;
  let gestureTarget: BoardTarget | null = null;
  let hoverTarget: BoardTarget | null = null;
  let lastHoverHit = Number.NEGATIVE_INFINITY;
  let lastTrackpadAt = Number.NEGATIVE_INFINITY;
  let lastPointer: { screen: Point; ev: PointerEvent } | null = null;
  let pinch: { center: Point; distance: number } | null = null;
  let lastCursor = "";
  const touches = new Map<number, Point>();

  const store = () => useAppStore.getState();

  const toScreen = (ev: { clientX: number; clientY: number }): Point => {
    const rect = element.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  };

  function buildEvent(ev: PointerEvent, screen: Point, target: BoardTarget | null): BoardPointerEvent | null {
    const geometry = getGeometry();
    if (!geometry) return null;
    const view = store().view;
    const stage = screenToLocal(view, screen);
    const perGame = stagePixelsPerGameUnit(geometry.map);
    return {
      game: geometry.stageToGame(stage),
      stage,
      screen,
      button: ev.button,
      buttons: ev.buttons,
      pointerId: ev.pointerId,
      pointerType: ev.pointerType,
      shiftKey: ev.shiftKey,
      altKey: ev.altKey,
      ctrlKey: ev.ctrlKey,
      metaKey: ev.metaKey,
      target,
      scale: view.scale,
      pxToGame: (lengthPx) => lengthPx / view.scale / perGame,
      native: ev,
    };
  }

  function track(screen: Point | null): void {
    const geometry = getGeometry();
    if (!screen || !geometry) {
      pointerTracker.set(null);
      return;
    }
    pointerTracker.set({ game: geometry.stageToGame(screenToLocal(store().view, screen)), screen });
  }

  function setCursor(): void {
    const tool = getTool();
    let cursor: string;
    if (mode === "pan" || mode === "pinch" || (mode === "tool" && alsoPan)) cursor = "grabbing";
    else if (spaceHeld) cursor = "grab";
    else if (tool?.cursor) cursor = tool.cursor;
    else if (tool?.allowsPan && !hoverTarget) cursor = "grab";
    else cursor = "default";
    if (cursor !== lastCursor) {
      lastCursor = cursor;
      element.style.cursor = cursor;
    }
  }

  function endGesture(): void {
    mode = "idle";
    activeId = -1;
    alsoPan = false;
    gestureTool = undefined;
    gestureTarget = null;
    pinch = null;
    setCursor();
  }

  function cancelToolPress(ev?: PointerEvent): void {
    if (mode !== "tool" || !gestureTool?.onPointerCancel) return;
    const source = ev ?? lastPointer?.ev;
    if (!source) return;
    const event = buildEvent(source, lastPointer?.screen ?? last, gestureTarget);
    if (event) gestureTool.onPointerCancel(event);
  }

  function startPinch(): void {
    const [a, b] = [...touches.values()];
    if (!a || !b) return;
    pinch = {
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.hypot(a.x - b.x, a.y - b.y),
    };
    mode = "pinch";
    setCursor();
  }

  function releaseCapture(id: number): void {
    if (element.hasPointerCapture?.(id)) element.releasePointerCapture(id);
  }

  function onPointerDown(ev: PointerEvent): void {
    const screen = toScreen(ev);
    lastPointer = { screen, ev };
    if (ev.pointerType === "touch") {
      touches.set(ev.pointerId, screen);
      if (touches.size >= 2) {
        if (mode === "tool") cancelToolPress(ev);
        if (mode === "tool" || mode === "pan") releaseCapture(activeId);
        startPinch();
        ev.preventDefault();
        return;
      }
    }
    if (mode !== "idle") return;

    if (ev.button === 1 || (ev.button === 0 && spaceHeld)) {
      mode = "pan";
      activeId = ev.pointerId;
      last = screen;
      element.setPointerCapture?.(ev.pointerId);
      element.focus({ preventScroll: true });
      ev.preventDefault();
      setCursor();
      return;
    }
    if (ev.button !== 0 || !ev.isPrimary) return;

    const tool = getTool();
    const target = hitTest(screen);
    mode = "tool";
    activeId = ev.pointerId;
    last = screen;
    gestureTool = tool;
    gestureTarget = target;
    alsoPan = tool?.allowsPan === true && target === null;
    element.setPointerCapture?.(ev.pointerId);
    element.focus({ preventScroll: true });
    ev.preventDefault();
    const event = buildEvent(ev, screen, target);
    if (event) tool?.onPointerDown?.(event);
    track(screen);
    setCursor();
  }

  function onPointerMove(ev: PointerEvent): void {
    const screen = toScreen(ev);
    lastPointer = { screen, ev };
    if (ev.pointerType === "touch" && touches.has(ev.pointerId)) touches.set(ev.pointerId, screen);

    if (mode === "pinch") {
      const [a, b] = [...touches.values()];
      if (a && b && pinch) {
        const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        store().transformView({
          dx: center.x - pinch.center.x,
          dy: center.y - pinch.center.y,
          factor: pinch.distance > 0 ? distance / pinch.distance : 1,
          anchor: center,
        });
        pinch = { center, distance };
      }
      return;
    }

    if (mode === "pan" && ev.pointerId === activeId) {
      store().panBy(screen.x - last.x, screen.y - last.y);
      last = screen;
      track(screen);
      return;
    }

    if (mode === "tool" && ev.pointerId === activeId) {
      if (alsoPan) store().panBy(screen.x - last.x, screen.y - last.y);
      last = screen;
      const event = buildEvent(ev, screen, gestureTarget);
      if (event) gestureTool?.onPointerMove?.(event);
      track(screen);
      return;
    }

    if (mode === "idle" && ev.pointerType !== "touch") {
      // Hover. Hit testing reads pixels back from the canvas, so it is rate limited.
      const t = now();
      if (t - lastHoverHit >= HOVER_HIT_INTERVAL_MS) {
        lastHoverHit = t;
        hoverTarget = hitTest(screen);
      }
      const event = buildEvent(ev, screen, hoverTarget);
      if (event) getTool()?.onPointerMove?.(event);
      track(screen);
      setCursor();
    }
  }

  function finish(ev: PointerEvent, cancelled: boolean): void {
    const screen = toScreen(ev);
    if (ev.pointerType === "touch") touches.delete(ev.pointerId);

    if (mode === "pinch") {
      // Fewer than two fingers left: stay quiet until all are up so the remaining finger does not jump the map.
      if (touches.size < 2) {
        pinch = null;
        mode = touches.size === 0 ? "idle" : "released";
        setCursor();
      }
      return;
    }
    if (mode === "released") {
      if (touches.size === 0) endGesture();
      return;
    }
    if (ev.pointerId !== activeId) return;

    if (mode === "tool") {
      const event = buildEvent(ev, screen, gestureTarget);
      if (event) {
        if (cancelled) gestureTool?.onPointerCancel?.(event);
        else gestureTool?.onPointerUp?.(event);
      }
    }
    releaseCapture(ev.pointerId);
    endGesture();
    track(screen);
  }

  function onWheel(ev: WheelEvent): void {
    ev.preventDefault();
    const t = now();
    const action = classifyWheel(ev, t, lastTrackpadAt);
    if (action.trackpad) lastTrackpadAt = t;
    if (action.kind === "zoom") store().zoomBy(action.factor, toScreen(ev));
    else store().panBy(action.dx, action.dy);
    // The map moved under a stationary pointer: the position it reports changed.
    track(toScreen(ev));
  }

  function onPointerLeave(): void {
    if (mode === "idle") {
      hoverTarget = null;
      track(null);
      setCursor();
    }
  }

  const onPointerUp = (ev: PointerEvent) => finish(ev, false);
  const onPointerCancel = (ev: PointerEvent) => finish(ev, true);
  element.addEventListener("pointerdown", onPointerDown);
  element.addEventListener("pointermove", onPointerMove);
  element.addEventListener("pointerup", onPointerUp);
  element.addEventListener("pointercancel", onPointerCancel);
  element.addEventListener("pointerleave", onPointerLeave);
  element.addEventListener("wheel", onWheel, { passive: false });
  setCursor();

  return {
    dispose() {
      cancelToolPress();
      element.removeEventListener("pointerdown", onPointerDown);
      element.removeEventListener("pointermove", onPointerMove);
      element.removeEventListener("pointerup", onPointerUp);
      element.removeEventListener("pointercancel", onPointerCancel);
      element.removeEventListener("pointerleave", onPointerLeave);
      element.removeEventListener("wheel", onWheel);
    },
    setSpaceHeld(held) {
      spaceHeld = held;
      setCursor();
    },
    refreshCursor: setCursor,
    cancelGesture() {
      if (mode === "tool") {
        cancelToolPress();
        releaseCapture(activeId);
        endGesture();
      }
    },
  };
}
