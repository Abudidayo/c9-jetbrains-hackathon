import type { Token } from "@/contract/board-doc";
import { useAppStore } from "@/store";
import { getBoardFrame, type BoardFrame } from "./boardFrame";
import {
  angleBetween,
  handleOffset,
  hasDirection,
  snapDegrees,
  storedRotation,
  HANDLE_DISTANCE_PX,
} from "./tokenGeometry";

/** Pointer slop around the handle's centre, in CSS pixels. Fingers get more. */
const HIT_RADIUS_MOUSE = 13;
const HIT_RADIUS_TOUCH = 22;
/** Closer to the token than this, the direction is too jittery to follow. */
const MIN_DRAG_PX = HANDLE_DISTANCE_PX / 4;

/** The one selected token that has a direction to turn, or undefined. */
export function rotatableSelection(): Token | undefined {
  const { board, selectedItemIds } = useAppStore.getState();
  if (selectedItemIds.length !== 1) return undefined;
  const item = board?.items.find((candidate) => candidate.id === selectedItemIds[0]);
  return item?.kind === "token" && hasDirection(item) ? item : undefined;
}

/** Where the rotate handle of a token is, in CSS pixels from the stage's top left. */
export function handleScreenPosition(frame: BoardFrame, token: Token) {
  const centre = frame.gameToScreen({ x: token.x, y: token.y });
  const offset = handleOffset(frame, token, frame.viewRotation);
  return { x: centre.x + offset.x, y: centre.y + offset.y };
}

/**
 * Makes the rotate handle of the selected wall or cone draggable. The handle is drawn by the tokens layer, but the
 * stage forwards pointer input to the active tool only, so the press is taken here, before the stage sees it (a
 * capture listener on the stage's element), whatever tool is active. A drag is one gesture: one undo step. Shift
 * snaps to 15 degrees, Escape or a cancelled pointer puts the old direction back.
 */
export function installRotateGesture(container: HTMLElement): () => void {
  let active: { pointerId: number; id: string } | null = null;
  let previousCursor = "";

  const toScreen = (ev: PointerEvent) => {
    const rect = container.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  };

  const finish = (commit: boolean) => {
    if (!active) return;
    const { pointerId } = active;
    active = null;
    if (container.hasPointerCapture?.(pointerId)) container.releasePointerCapture(pointerId);
    container.style.cursor = previousCursor;
    window.removeEventListener("keydown", onKey, true);
    const state = useAppStore.getState();
    if (commit) state.endBoardGesture();
    else state.cancelBoardGesture();
  };

  function onKey(ev: KeyboardEvent) {
    if (ev.key !== "Escape") return;
    ev.stopPropagation();
    finish(false);
  }

  const onDown = (ev: PointerEvent) => {
    if (active || ev.button !== 0 || !ev.isPrimary) return;
    const token = rotatableSelection();
    const frame = getBoardFrame();
    if (!token || !frame) return;
    const handle = handleScreenPosition(frame, token);
    const at = toScreen(ev);
    const radius = ev.pointerType === "touch" ? HIT_RADIUS_TOUCH : HIT_RADIUS_MOUSE;
    if (Math.hypot(at.x - handle.x, at.y - handle.y) > radius) return;

    ev.stopImmediatePropagation();
    ev.preventDefault();
    active = { pointerId: ev.pointerId, id: token.id };
    container.setPointerCapture?.(ev.pointerId);
    previousCursor = container.style.cursor;
    container.style.cursor = "grabbing";
    window.addEventListener("keydown", onKey, true);
    useAppStore.getState().beginBoardGesture();
  };

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== active?.pointerId) return;
    ev.stopImmediatePropagation();
    const { board } = useAppStore.getState();
    const token = board?.items.find((item) => item.id === active?.id);
    const frame = getBoardFrame();
    if (token?.kind !== "token" || !frame) return;
    const centre = frame.gameToScreen({ x: token.x, y: token.y });
    const at = toScreen(ev);
    if (Math.hypot(at.x - centre.x, at.y - centre.y) < MIN_DRAG_PX) return;
    let degrees = angleBetween({ x: token.x, y: token.y }, frame.screenToGame(at));
    if (ev.shiftKey) degrees = snapDegrees(degrees);
    const next = storedRotation(degrees);
    useAppStore
      .getState()
      .updateBoardItem(token.id, (item) =>
        item.kind === "token" && item.rotation_deg !== next ? { ...item, rotation_deg: next } : item,
      );
  };

  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId !== active?.pointerId) return;
    ev.stopImmediatePropagation();
    finish(true);
  };
  const onCancel = (ev: PointerEvent) => {
    if (ev.pointerId !== active?.pointerId) return;
    ev.stopImmediatePropagation();
    finish(false);
  };

  container.addEventListener("pointerdown", onDown, true);
  container.addEventListener("pointermove", onMove, true);
  container.addEventListener("pointerup", onUp, true);
  container.addEventListener("pointercancel", onCancel, true);
  return () => {
    finish(false);
    container.removeEventListener("pointerdown", onDown, true);
    container.removeEventListener("pointermove", onMove, true);
    container.removeEventListener("pointerup", onUp, true);
    container.removeEventListener("pointercancel", onCancel, true);
  };
}
