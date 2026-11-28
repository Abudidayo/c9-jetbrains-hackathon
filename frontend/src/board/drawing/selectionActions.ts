import type { BoardItem } from "@/store/boardEditSlice";
import { getVisibleBoardItems } from "@/notes/visibility";
import { useAppStore } from "@/store";
import { newItemId } from "./ids";
import { translateItem } from "./itemGeometry";
import { getBoardProjection } from "./projection";
import { roundCoord } from "./simplify";

/** Nudge distances in screen pixels: an arrow key, and an arrow key with Shift. */
export const NUDGE_PX = 1;
export const NUDGE_BIG_PX = 10;
/** Where a duplicate lands relative to its original, in screen pixels (down and to the right, whatever the view). */
export const DUPLICATE_OFFSET_PX = 16;

export type NudgeDirection = "up" | "down" | "left" | "right";

const store = () => useAppStore.getState();

const selectedItems = (): BoardItem[] => {
  const { board, selectedItemIds } = store();
  const ids = new Set(selectedItemIds);
  return board?.items.filter((item) => ids.has(item.id)) ?? [];
};

/** Removes the selected items. */
export function deleteSelection(): void {
  const ids = store().selectedItemIds;
  if (ids.length > 0) store().removeBoardItems(ids);
}

/** Moves the selection by a screen-pixel vector (so "up" is up on screen in every view rotation). One edit. */
export function moveSelectionByScreen(dx: number, dy: number): void {
  const projection = getBoardProjection();
  const ids = new Set(store().selectedItemIds);
  if (!projection || ids.size === 0) return;
  const delta = projection.screenVectorToGame(dx, dy);
  store().editBoardItems((items) =>
    items.map((item) => (ids.has(item.id) ? translateItem(item, delta.x, delta.y) : item)),
  );
}

const NUDGE_VECTORS: Record<NudgeDirection, [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

export function nudgeSelection(direction: NudgeDirection, big = false): void {
  const [x, y] = NUDGE_VECTORS[direction];
  const step = big ? NUDGE_BIG_PX : NUDGE_PX;
  moveSelectionByScreen(x * step, y * step);
}

/** Copies the selection, offset a little, and selects the copies. One undo step. */
export function duplicateSelection(): void {
  const projection = getBoardProjection();
  const originals = selectedItems();
  if (!projection || originals.length === 0) return;
  const offset = projection.screenVectorToGame(DUPLICATE_OFFSET_PX, DUPLICATE_OFFSET_PX);
  const copies = originals.map((item) => {
    const moved = translateItem(item, offset.x, offset.y);
    return roundItem({ ...moved, id: newItemId() });
  });
  store().addBoardItems(copies);
  store().setSelectedItems(copies.map((item) => item.id));
}

function roundItem(item: BoardItem): BoardItem {
  if (item.kind === "drawing") return { ...item, points: item.points.map(roundCoord) as typeof item.points };
  return { ...item, x: roundCoord(item.x), y: roundCoord(item.y) };
}

export function selectAll(): void {
  store().setSelectedItems(getVisibleBoardItems(store()).map((item) => item.id));
}

export function clearSelection(): void {
  store().setSelectedItems([]);
}

export interface StyleChange {
  color?: string;
  width?: number;
}

/**
 * Applies a colour and/or stroke width to the selected drawings (both) and notes (colour only). One undo step; nothing
 * is recorded when nothing changes. Returns whether any selected item could take the style.
 */
export function restyleSelection(change: StyleChange): boolean {
  const ids = new Set(store().selectedItemIds);
  let applicable = false;
  store().editBoardItems((items) => {
    let changed = false;
    const next = items.map((item) => {
      if (!ids.has(item.id) || item.kind === "token") return item;
      // A note has no stroke width, so a width change does not apply to it.
      if (item.kind === "drawing" || change.color !== undefined) applicable = true;
      const color = change.color ?? item.color;
      const width = item.kind === "drawing" ? (change.width ?? item.width) : undefined;
      if (color === item.color && (item.kind !== "drawing" || width === item.width)) return item;
      changed = true;
      return item.kind === "drawing" ? { ...item, color, width: width! } : { ...item, color };
    });
    return changed ? next : items;
  });
  return applicable;
}
