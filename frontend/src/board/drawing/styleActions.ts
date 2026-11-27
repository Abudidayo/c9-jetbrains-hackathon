import type { useAppStore } from "@/store";
import { useDrawingStore } from "./drawingStore";
import { restyleSelection } from "./selectionActions";

/** Colour choice: restyles the selected drawings and notes, or, with none selected, sets the colour of the next one. */
export function chooseColor(color: string): void {
  if (!restyleSelection({ color })) useDrawingStore.getState().setColor(color);
}

/** Width choice: restyles the selected drawings, or, with none selected, sets the width of the next drawing. */
export function chooseWidth(width: number): void {
  if (!restyleSelection({ width })) useDrawingStore.getState().setWidth(width);
}

type AppSnapshot = ReturnType<typeof useAppStore.getState>;

/** The colour all selected drawings and notes share, uppercase; null when they differ or none is selected. */
export function selectedColor(state: AppSnapshot): string | null {
  const ids = new Set(state.selectedItemIds);
  const colors = new Set<string>();
  for (const item of state.board?.items ?? []) {
    if (ids.has(item.id) && item.kind !== "token") colors.add(item.color.toUpperCase());
  }
  return colors.size === 1 ? [...colors][0]! : null;
}

/** The stroke width all selected drawings share; null when they differ or no drawing is selected. */
export function selectedWidth(state: AppSnapshot): number | null {
  const ids = new Set(state.selectedItemIds);
  const widths = new Set<number>();
  for (const item of state.board?.items ?? [])
    if (ids.has(item.id) && item.kind === "drawing") widths.add(item.width);
  return widths.size === 1 ? [...widths][0]! : null;
}

/** Whether a selected item can take a colour (the bar then shows and changes the selection, not the next drawing). */
export function hasStyleTarget(state: AppSnapshot): boolean {
  const ids = new Set(state.selectedItemIds);
  return (state.board?.items ?? []).some((item) => ids.has(item.id) && item.kind !== "token");
}
