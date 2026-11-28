import type { Rotation } from "@/maps";

// Pure view math for the board. No React, no Konva.
//
// Two coordinate frames besides game coordinates:
//   - "stage-local": pixels of the unrotated map frame, 0..MAP_SIZE on both axes (the map image is drawn at 0,0 and
//     scaled to MAP_SIZE whatever its natural size). This is the frame every layer draws in.
//   - "screen": CSS pixels from the top-left of the board stage.
//
// The view is one transform from stage-local to screen: rotate clockwise by `rotation` about the map centre, scale by
// `scale`, then put the map centre at `offset`. It is exactly what a Konva node with `x/y = offset`,
// `scaleX/scaleY = scale`, `rotation`, `offsetX/offsetY = MAP_SIZE / 2` does, so the layers carry it and children
// never see it.

/** Side of the square map frame, in stage-local pixels. */
export const MAP_SIZE = 1024;
const CENTRE = MAP_SIZE / 2;

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface ViewTransform {
  /** Screen pixels per stage-local pixel. */
  scale: number;
  /** Where the centre of the map frame sits on the screen. */
  offset: Point;
  /** Clockwise, as Konva rotates. */
  rotation: Rotation;
}

export interface ZoomLimits {
  min: number;
  max: number;
}

/** Zoom out to half of "fit", in to at most 12 times it (and never past 8 screen pixels per map pixel). */
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 12;
const MAX_SCALE = 8;
/** At least this much of the map (screen px) stays on screen along each axis, so it can never be lost. */
const MIN_VISIBLE = 120;

/** Rotates a vector clockwise (y down) by a multiple of 90 degrees, exactly (no cos/sin rounding). */
export function rotateVector(v: Point, rotation: number): Point {
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: 0 - v.y, y: v.x };
    case 180:
      return { x: 0 - v.x, y: 0 - v.y };
    case 270:
      return { x: v.y, y: 0 - v.x };
    default:
      return { x: v.x, y: v.y };
  }
}

/** Stage-local point to screen point. */
export function localToScreen(view: ViewTransform, local: Point): Point {
  const r = rotateVector({ x: local.x - CENTRE, y: local.y - CENTRE }, view.rotation);
  return { x: view.offset.x + r.x * view.scale, y: view.offset.y + r.y * view.scale };
}

/** The exact inverse of {@link localToScreen}. */
export function screenToLocal(view: ViewTransform, screen: Point): Point {
  const r = rotateVector(
    { x: (screen.x - view.offset.x) / view.scale, y: (screen.y - view.offset.y) / view.scale },
    -view.rotation,
  );
  return { x: r.x + CENTRE, y: r.y + CENTRE };
}

/** Screen pixels the map takes along each axis (the rotated square keeps the same extent for every rotation). */
export function mapExtent(view: ViewTransform): number {
  return MAP_SIZE * view.scale;
}

/**
 * Height kept free above and below a fitted map for the controls that float over the board (style bar at the top,
 * moment bar, callouts toggle and zoom controls at the bottom). The same on both sides, so the map stays centred.
 */
export const FIT_CHROME_INSET = 56;
/** Below this height the insets would cost more map than they save: the map uses the whole viewport. */
const FIT_CHROME_MIN_HEIGHT = 420;

/** The scale at which the whole map fits the viewport with a little air around it, clear of the floating controls. */
export function fitScale(viewport: Size): number {
  const height =
    viewport.height >= FIT_CHROME_MIN_HEIGHT ? viewport.height - FIT_CHROME_INSET * 2 : viewport.height;
  const shortSide = Math.min(viewport.width, height);
  if (shortSide <= 0) return 1;
  const padding = Math.min(32, Math.max(12, shortSide * 0.04));
  return Math.max(0.01, (shortSide - padding * 2) / MAP_SIZE);
}

/** The map fitted and centred. */
export function fitView(viewport: Size, rotation: Rotation): ViewTransform {
  return { scale: fitScale(viewport), offset: { x: viewport.width / 2, y: viewport.height / 2 }, rotation };
}

export function zoomLimits(fit: number): ZoomLimits {
  return { min: fit * MIN_ZOOM, max: Math.max(fit * 2, Math.min(fit * MAX_ZOOM, MAX_SCALE)) };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Keeps part of the map on screen: along each axis the map's centre may go as far as `MIN_VISIBLE` (or less on a small
 * viewport or a small map) of the map's edge short of the viewport's opposite edge.
 */
export function clampView(view: ViewTransform, viewport: Size): ViewTransform {
  if (viewport.width <= 0 || viewport.height <= 0) return view;
  const half = mapExtent(view) / 2;
  const marginX = Math.min(MIN_VISIBLE, half, viewport.width / 2);
  const marginY = Math.min(MIN_VISIBLE, half, viewport.height / 2);
  const x = clamp(view.offset.x, marginX - half, viewport.width - marginX + half);
  const y = clamp(view.offset.y, marginY - half, viewport.height - marginY + half);
  if (x === view.offset.x && y === view.offset.y) return view;
  return { ...view, offset: { x, y } };
}

export function panView(view: ViewTransform, dx: number, dy: number, viewport: Size): ViewTransform {
  return clampView({ ...view, offset: { x: view.offset.x + dx, y: view.offset.y + dy } }, viewport);
}

/**
 * Multiplies the scale by `factor` (within `limits`) keeping the stage-local point under `anchor` where it is on the
 * screen. The point under the cursor before a zoom is the point under the cursor after it.
 */
export function zoomView(
  view: ViewTransform,
  factor: number,
  anchor: Point,
  limits: ZoomLimits,
  viewport: Size,
): ViewTransform {
  const scale = clamp(view.scale * factor, limits.min, limits.max);
  const applied = scale / view.scale;
  const offset = {
    x: anchor.x + (view.offset.x - anchor.x) * applied,
    y: anchor.y + (view.offset.y - anchor.y) * applied,
  };
  return clampView({ ...view, scale, offset }, viewport);
}

/** Turns the view to another rotation, keeping the stage-local point under `anchor` where it is on the screen. */
export function rotateView(
  view: ViewTransform,
  rotation: Rotation,
  anchor: Point,
  viewport: Size,
): ViewTransform {
  if (rotation === view.rotation) return view;
  const local = screenToLocal(view, anchor);
  const r = rotateVector({ x: local.x - CENTRE, y: local.y - CENTRE }, rotation);
  return clampView(
    {
      scale: view.scale,
      rotation,
      offset: { x: anchor.x - r.x * view.scale, y: anchor.y - r.y * view.scale },
    },
    viewport,
  );
}

/** 100 means "fits the board"; below 100 the map is smaller than the fit. */
export function zoomPercent(view: Pick<ViewTransform, "scale">, fit: number): number {
  return Math.round((view.scale / fit) * 100);
}
