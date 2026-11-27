import { useAppStore } from "@/store";
import { getBoardProjection } from "@/board/drawing/projection";
import { drawingBounds, noteScreenRect, TOKEN_RADIUS_PX, type Rect } from "@/board/drawing/itemGeometry";
import type { BoardItem } from "@/store/boardEditSlice";
import { describeMoment } from "./pin";
import { PinFilledIcon } from "./icons";
import styles from "./NotesBoardChrome.module.css";

function screenRect(
  item: BoardItem,
  project: (p: { x: number; y: number }) => { x: number; y: number },
): Rect {
  switch (item.kind) {
    case "token": {
      const at = project(item);
      return {
        x: at.x - TOKEN_RADIUS_PX,
        y: at.y - TOKEN_RADIUS_PX,
        width: TOKEN_RADIUS_PX * 2,
        height: TOKEN_RADIUS_PX * 2,
      };
    }
    case "note":
      return noteScreenRect(item, project);
    case "drawing":
      return drawingBounds(item, project);
  }
}

/**
 * A small pin on each selected pinned item, so it is clear why the item goes away when time moves. HTML over the board
 * (not a canvas layer), so it is never part of an exported picture. It only re-renders with the view while something
 * pinned is selected.
 */
export function PinBadges() {
  const items = useAppStore((state) => state.board?.items);
  const selectedIds = useAppStore((state) => state.selectedItemIds);
  useAppStore((state) => state.view);
  useAppStore((state) => state.board?.orientation);
  useAppStore((state) => state.board?.map);

  const ids = new Set(selectedIds);
  const pinned = (items ?? []).filter((item) => ids.has(item.id) && item.pin !== null);
  if (pinned.length === 0) return null;
  const projection = getBoardProjection();
  if (!projection) return null;

  return (
    <>
      {pinned.map((item) => {
        const rect = screenRect(item, projection.toScreen);
        return (
          <span
            key={item.id}
            className={styles.badge}
            style={{ left: rect.x + rect.width / 2, top: rect.y - 6 }}
            title={item.pin ? `Pinned: ${describeMoment(item.pin)}` : undefined}
            data-testid="pin-badge"
          >
            <PinFilledIcon />
          </span>
        );
      })}
    </>
  );
}
