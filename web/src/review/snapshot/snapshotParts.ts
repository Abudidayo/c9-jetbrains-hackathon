import { createContext } from "react";
import type { Rect, WholePart } from "./snapshotView";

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
