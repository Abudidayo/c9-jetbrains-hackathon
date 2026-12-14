import { createContext } from "react";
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

/** The map's square on screen. The board keeps the square map in the middle of its box. */
export function mapSquare(area: HTMLElement | null): Square | null {
  const board = area?.querySelector<SVGSVGElement>(".map-board");
  const box = board?.getBoundingClientRect();
  if (!box || !box.width || !box.height) return null;
  const size = Math.min(box.width, box.height);
  const left = box.left + (box.width - size) / 2;
  const top = box.top + (box.height - size) / 2;
  return { left, top, right: left + size, bottom: top + size, size };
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
      const square = mapSquare(mapArea());
      return square ? box ? screenBox(square, box) : square : at;
    };
  }
  return () => part?.isConnected ? part.getBoundingClientRect() : at;
}
