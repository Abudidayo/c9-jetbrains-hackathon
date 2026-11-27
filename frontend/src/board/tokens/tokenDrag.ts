import { clientToGame } from "./boardFrame";
import { PLACEABLE_SLOTS, type PlaceableItem } from "./paletteModel";
import { placeToken } from "./placement";
import { usePaletteStore } from "./paletteStore";

/** The drag-and-drop payload type: a palette item dragged onto the map. */
export const TOKEN_DRAG_MIME = "application/x-motif-token";

export function writeDragItem(transfer: DataTransfer, item: PlaceableItem): void {
  transfer.setData(TOKEN_DRAG_MIME, JSON.stringify(item));
  transfer.setData("text/plain", item.agent);
  transfer.effectAllowed = "copy";
}

export function hasDragItem(transfer: DataTransfer | null): boolean {
  return transfer !== null && Array.from(transfer.types).includes(TOKEN_DRAG_MIME);
}

/** Reads and checks a dropped payload; null for anything else. */
export function readDragItem(transfer: DataTransfer): PlaceableItem | null {
  try {
    const raw: unknown = JSON.parse(transfer.getData(TOKEN_DRAG_MIME));
    if (typeof raw !== "object" || raw === null) return null;
    const { token_type, agent, slot } = raw as Record<string, unknown>;
    if (typeof agent !== "string" || agent === "") return null;
    if (token_type === "agent") return { token_type, agent };
    if (token_type === "ability" && PLACEABLE_SLOTS.some((s) => s === slot)) {
      return { token_type, agent, slot: slot as (typeof PLACEABLE_SLOTS)[number] };
    }
    return null;
  } catch {
    return null;
  }
}

/** Place a dropped item at the drop point. Returns whether a token was placed. */
export function dropOnBoard(event: Pick<DragEvent, "clientX" | "clientY" | "dataTransfer">): boolean {
  if (!event.dataTransfer) return false;
  const item = readDragItem(event.dataTransfer);
  const at = clientToGame(event);
  if (!item || !at) return false;
  placeToken(item, usePaletteStore.getState().side, at);
  return true;
}
