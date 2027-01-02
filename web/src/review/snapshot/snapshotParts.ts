import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { BoardBox } from "../../map";
import { MAP_SIZE } from "../../map/projection";
import type { PartTarget, Rect, WholePart } from "./snapshotView";

/** What the camera offers the parts of the review that can be taken whole. */
export interface SnapshotControls {
  /** The coach is picking a part with the camera. */
  picking: boolean;
  /** Takes a part whole: straight to the note. `from` gets the focus back when the note closes. */
  take: (target: WholePart, part: Element | null, from: HTMLElement | null) => void;
}

export const SnapshotContext = createContext<SnapshotControls | null>(null);

/** Beside a snapshot's picture, where what a panel in it offers to click can be clicked: the picture is only looked at. */
export const PictureActionsContext = createContext<HTMLElement | null>(null);

/** A button of a panel, such as Try again, beside the picture when the panel is drawn in one, else where it is. */
export function PictureAction({ children }: { children: ReactNode }) {
  const slot = useContext(PictureActionsContext);
  return slot ? createPortal(children, slot) : children;
}

/**
 * Marks the element of a part the camera can take whole, so a click on it while picking takes it, and the picking
 * outline can name it.
 */
export function snapshotPart(target: WholePart, label: string) {
  return { "data-snapshot-part": JSON.stringify(target), "data-snapshot-label": label };
}

/** The part an element belongs to, as its element carries it. */
export function partOf(element: Element | null): { target: WholePart; label: string; element: Element } | null {
  const part = element?.closest("[data-snapshot-part]");
  if (!part) return null;
  try {
    return {
      target: JSON.parse(part.getAttribute("data-snapshot-part") ?? "") as WholePart,
      label: part.getAttribute("data-snapshot-label") ?? "",
      element: part,
    };
  } catch {
    return null;
  }
}

export type Square = Rect & { size: number };

/** The part of the board an SVG board shows, from its viewBox: the whole map unless it is zoomed or cut to a box. */
function shownPart(board: SVGSVGElement): BoardBox {
  const [x, y, width, height] = (board.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  return width > 0 && height > 0 ? { x, y, width, height } : { x: 0, y: 0, width: MAP_SIZE, height: MAP_SIZE };
}

/**
 * The whole map's square on screen. The board keeps what it shows in the middle of its box; zoomed in, the square is
 * bigger than the box and runs past it (D-067), so a point on screen still turns into the same point of the map.
 */
export function mapSquare(area: HTMLElement | null): Square | null {
  const board = area?.querySelector<SVGSVGElement>(".map-board");
  const box = board?.getBoundingClientRect();
  if (!board || !box || !box.width || !box.height) return null;
  const shown = shownPart(board);
  const scale = Math.min(box.width / shown.width, box.height / shown.height);
  const size = MAP_SIZE * scale;
  const left = box.left + box.width / 2 - (shown.x + shown.width / 2) * scale;
  const top = box.top + box.height / 2 - (shown.y + shown.height / 2) * scale;
  return { left, top, right: left + size, bottom: top + size, size };
}

/** The part of the map's square in sight on screen: all of it, or what the map section shows of it when zoomed in. */
export function mapInSight(area: HTMLElement | null): Rect | null {
  const square = mapSquare(area);
  const box = area?.querySelector(".map-board")?.getBoundingClientRect();
  const frame = area?.getBoundingClientRect();
  // At the whole map the square fits in the board, all of it in sight.
  if (!square || !box || square.size <= Math.min(box.width, box.height) + .5 || !frame?.width || !frame.height) return square;
  const sight = {
    left: Math.max(square.left, frame.left), top: Math.max(square.top, frame.top),
    right: Math.min(square.right, frame.right), bottom: Math.min(square.bottom, frame.bottom),
  };
  return sight.right > sight.left && sight.bottom > sight.top ? sight : square;
}

/** The labels' plates of the coach's drawings as the browser drew them on the map, in board units, by drawing. */
export function drawnPlates(area: HTMLElement | null): Map<string, BoardBox> {
  const plates = new Map<string, BoardBox>();
  const square = mapSquare(area);
  if (!area || !square) return plates;
  const scale = MAP_SIZE / square.size;
  for (const plate of area.querySelectorAll(".map-board [data-drawing-id] .draw-map-label > span")) {
    const id = plate.closest("[data-drawing-id]")?.getAttribute("data-drawing-id");
    const box = plate.getBoundingClientRect();
    if (!id || !box.width || !box.height) continue;
    plates.set(id, {
      x: (box.left - square.left) * scale, y: (box.top - square.top) * scale, width: box.width * scale, height: box.height * scale,
    });
  }
  return plates;
}

/** A box on the board, on screen, for the map's square on screen. */
export function screenBox(square: Square, box: BoardBox): Rect {
  const at = (x: number, y: number) => ({ x: square.left + (x / MAP_SIZE) * square.size, y: square.top + (y / MAP_SIZE) * square.size });
  const start = at(box.x, box.y);
  const end = at(box.x + box.width, box.y + box.height);
  return { left: start.x, top: start.y, right: end.x, bottom: end.y };
}

/**
 * Where what was picked is on screen now, measured again each time: the review moves when the window changes size.
 * `at` is where it was when it was picked, for when it can no longer be measured.
 */
export function pickedNow(target: PartTarget, at: Rect, part: Element | null, mapArea: () => HTMLElement | null): () => Rect {
  if (target.part === "map") {
    const box = target.box;
    return () => {
      const area = mapArea();
      const square = mapSquare(area);
      return square ? box ? screenBox(square, box) : mapInSight(area) ?? square : at;
    };
  }
  return () => part?.isConnected ? part.getBoundingClientRect() : at;
}
