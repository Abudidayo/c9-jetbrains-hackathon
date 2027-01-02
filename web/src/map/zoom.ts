import { createContext, useContext, useSyncExternalStore } from "react";
import { MAP_SIZE } from "./projection";

/**
 * How far the live map is zoomed in and where it looks (D-067): `zoom` times the whole map, centred on (`x`, `y`) in
 * board units. The whole map is zoom 1, centred on the board's middle.
 */
export interface ZoomView {
  zoom: number;
  x: number;
  y: number;
}

/** A size on screen, in pixels: the board's box. */
export interface ScreenSize {
  width: number;
  height: number;
}

type Point = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 6;
/** One press of a button or key zooms this much. */
export const ZOOM_STEP = 1.5;
export const WHOLE_MAP: ZoomView = { zoom: 1, x: MAP_SIZE / 2, y: MAP_SIZE / 2 };

const within = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Zoomed in, past what rounding leaves of a return to the whole map. */
export const isZoomed = (view: ZoomView) => view.zoom > MIN_ZOOM + 1e-3;

/** Screen pixels to one board unit. The board fits the whole map's square inside its box, then zooms it. */
export function pixelsPerUnit(view: ZoomView, size: ScreenSize) {
  return Math.min(size.width, size.height) * view.zoom / MAP_SIZE;
}

/**
 * The view kept in range: zoom from 1 to 6, and the map never moved out of sight. Along a side where the board's box
 * shows more than the whole map, the map stays in the middle, as it is at zoom 1. Along a side where it shows less,
 * the box's edges stay on the map.
 */
export function keepInRange(view: ZoomView, size: ScreenSize): ZoomView {
  const zoom = within(Number.isFinite(view.zoom) ? view.zoom : MIN_ZOOM, MIN_ZOOM, MAX_ZOOM);
  if (zoom <= MIN_ZOOM + 1e-3) return WHOLE_MAP;
  if (!size.width || !size.height) return { ...view, zoom };
  const scale = pixelsPerUnit({ ...view, zoom }, size);
  const axis = (centre: number, shown: number) =>
    shown >= MAP_SIZE ? MAP_SIZE / 2 : within(Number.isFinite(centre) ? centre : MAP_SIZE / 2, shown / 2, MAP_SIZE - shown / 2);
  return { zoom, x: axis(view.x, size.width / scale), y: axis(view.y, size.height / scale) };
}

/** The square of the board the SVG's viewBox shows: the whole map's square, zoomed round the view's centre. */
export function viewBoxOf(view: ZoomView): Box {
  const side = MAP_SIZE / view.zoom;
  return { x: view.x - side / 2, y: view.y - side / 2, width: side, height: side };
}

/**
 * All the board the box shows, in board units, past the map's edges where the box is wider than the map. A box with no
 * size, as a hidden snapshot picture has, shows the view's own square.
 */
export function shownBox(view: ZoomView, size: ScreenSize): Box {
  if (!size.width || !size.height) return viewBoxOf(view);
  const scale = pixelsPerUnit(view, size);
  const width = size.width / scale;
  const height = size.height / scale;
  return { x: view.x - width / 2, y: view.y - height / 2, width, height };
}

/** The point on the board under a point of the board's box, in pixels from the box's top left corner. */
export function boardPoint(view: ZoomView, size: ScreenSize, at: Point): Point {
  const scale = pixelsPerUnit(view, size);
  return { x: view.x + (at.x - size.width / 2) / scale, y: view.y + (at.y - size.height / 2) / scale };
}

/** Zooms by `factor` towards `at` (pixels in the box), so the map under it stays under it, as far as the range lets. */
export function zoomAt(view: ZoomView, size: ScreenSize, factor: number, at?: Point): ZoomView {
  const from = keepInRange(view, size);
  const zoom = within(from.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const point = at ?? { x: size.width / 2, y: size.height / 2 };
  const under = boardPoint(from, size, point);
  const scale = pixelsPerUnit({ ...from, zoom }, size);
  return keepInRange({
    zoom, x: under.x - (point.x - size.width / 2) / scale, y: under.y - (point.y - size.height / 2) / scale,
  }, size);
}

/** Moves the map by a drag of (`dx`, `dy`) pixels: the map follows the pointer. */
export function moveBy(view: ZoomView, size: ScreenSize, dx: number, dy: number): ZoomView {
  const from = keepInRange(view, size);
  const scale = pixelsPerUnit(from, size);
  return keepInRange({ zoom: from.zoom, x: from.x - dx / scale, y: from.y - dy / scale }, size);
}

/** The same spot of the map after the board turns by `turn` degrees clockwise ("View from"). */
export function turnView(view: ZoomView, turn: number): ZoomView {
  const angle = turn * Math.PI / 180;
  const dx = view.x - MAP_SIZE / 2;
  const dy = view.y - MAP_SIZE / 2;
  return {
    zoom: view.zoom,
    x: MAP_SIZE / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: MAP_SIZE / 2 + dx * Math.sin(angle) + dy * Math.cos(angle),
  };
}

/**
 * How much bigger a mark is drawn on the board when zoomed (faces, tags, icons, line widths): it grows on screen by
 * the square root of the zoom, so players standing close open up without their faces filling the screen.
 */
export const markScale = (zoom: number) => 1 / Math.sqrt(zoom);

/** The zoom of one game's review, kept across its rounds and tabs. Listeners hear every change. */
export interface ZoomStore {
  get: () => ZoomView;
  set: (next: ZoomView) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createZoomStore(start: ZoomView = WHOLE_MAP): ZoomStore {
  let view = start;
  const listeners = new Set<() => void>();
  return {
    get: () => view,
    set: (next) => {
      if (next.zoom === view.zoom && next.x === view.x && next.y === view.y) return;
      view = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The live map's zoom, given by the review round its map. Pictures of snapshots are outside it and never zoom. */
export const MapZoomContext = createContext<ZoomStore | null>(null);

const still = () => () => {};
const whole = () => WHOLE_MAP;

/** The zoom of the store given, followed as it changes, or the whole map without one. */
export function useZoomView(store: ZoomStore | null): ZoomView {
  return useSyncExternalStore(store?.subscribe ?? still, store?.get ?? whole, store?.get ?? whole);
}

/**
 * What a layer on the board needs to size its marks: board units to one screen pixel now (`unit`), the zoom, how much a
 * mark is scaled on the board (`mark`), and the part of the map in sight, in board units.
 */
export interface BoardScale {
  unit: number;
  zoom: number;
  mark: number;
  visible: Box;
}

export const BoardScaleContext = createContext<BoardScale | null>(null);

const wholeBoard: BoardScale = { unit: 1, zoom: 1, mark: 1, visible: { x: 0, y: 0, width: MAP_SIZE, height: MAP_SIZE } };

/** The board's scale, from the map the layer is drawn in. A layer drawn outside a map gets the whole map at zoom 1. */
export function useBoardScale(): BoardScale {
  return useContext(BoardScaleContext) ?? wholeBoard;
}

/** Whether a mark there is in sight on a zoomed map. One that isn't is no stop for the keyboard: nothing would show. */
export const inSight = ({ zoom, visible }: BoardScale, { x, y }: Point) => zoom === 1
  || (x >= visible.x && x <= visible.x + visible.width && y >= visible.y && y <= visible.y + visible.height);

/** The part of `box` on the map, in board units. */
export function onMapPart(box: Box): Box {
  const x = Math.max(0, box.x);
  const y = Math.max(0, box.y);
  return {
    x, y, width: Math.max(0, Math.min(MAP_SIZE, box.x + box.width) - x), height: Math.max(0, Math.min(MAP_SIZE, box.y + box.height) - y),
  };
}
