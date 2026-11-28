import type { GamePoint } from "@/maps";
import type { BoardPointerEvent } from "@/board/stage/boardPointer";
import type { Point } from "@/board/stage/viewMath";
import { getVisibleBoardItems } from "@/notes/visibility";
import { useAppStore } from "@/store";
import type { BoardItem } from "@/store/boardEditSlice";
import { useDrawingStore } from "./drawingStore";
import { listenForEscape } from "./escapeKey";
import { itemIntersectsScreenRect, rectBetween, translateItem } from "./itemGeometry";
import { startEditingNote } from "./noteEditing";
import { getBoardProjection } from "./projection";
import { roundCoord } from "./simplify";
import { DRAG_THRESHOLD_PX } from "./strokeSizing";

/** Two presses on the same note within this time (ms) and distance (screen px) are a double click. */
const DOUBLE_CLICK_MS = 450;
const DOUBLE_CLICK_PX = 6;

type Drag =
  | {
      kind: "move";
      originals: Map<string, BoardItem>;
      startGame: GamePoint;
      startScreen: Point;
      begun: boolean;
      /** A plain click on one item of a multi-selection selects just that item when released without a drag. */
      collapseTo: string | null;
      stopEscape: () => void;
    }
  | { kind: "marquee"; startScreen: Point; base: string[]; stopEscape: () => void }
  | { kind: "empty"; startScreen: Point; moved: boolean };

const store = () => useAppStore.getState();
const farFrom = (a: Point, b: Point, px: number) => Math.hypot(a.x - b.x, a.y - b.y) > px;

function roundItem(item: BoardItem): BoardItem {
  if (item.kind === "drawing") return { ...item, points: item.points.map(roundCoord) as typeof item.points };
  return { ...item, x: roundCoord(item.x), y: roundCoord(item.y) };
}

/**
 * The behaviour of the Select / pan tool, for every kind of item:
 *  - click selects, Shift / Cmd / Ctrl + click toggles, a click on empty map clears (a drag on empty map pans);
 *  - dragging a selected item moves the whole selection as one undo step;
 *  - Shift + drag on empty map selects what the rectangle touches (added to the current selection);
 *  - double-clicking a note edits it.
 * Keyboard (delete, nudge, duplicate...) is in `useSelectionKeyboard`.
 */
export function createSelectBehavior() {
  let drag: Drag | null = null;
  let hoverId: string | null = null;
  let shiftDown = false;
  let lastNoteClick: { id: string; at: number; screen: Point } | null = null;

  if (typeof window !== "undefined") {
    // The stage decides whether a press pans before it calls the tool, so `allowsPan` has to know about Shift already.
    const track = (event: KeyboardEvent | PointerEvent) => {
      shiftDown = event.shiftKey;
    };
    window.addEventListener("pointerdown", track, true);
    window.addEventListener("keydown", track, true);
    window.addEventListener("keyup", track, true);
  }

  const end = () => {
    if (drag && drag.kind !== "empty") drag.stopEscape();
    drag = null;
    useDrawingStore.getState().setMarquee(null);
  };

  const cancel = () => {
    if (drag?.kind === "move" && drag.begun) store().cancelBoardGesture();
    end();
  };

  function startMove(e: BoardPointerEvent, collapseTo: string | null) {
    const ids = new Set(store().selectedItemIds);
    const originals = new Map<string, BoardItem>();
    for (const item of store().board?.items ?? []) if (ids.has(item.id)) originals.set(item.id, item);
    drag = {
      kind: "move",
      originals,
      startGame: e.game,
      startScreen: e.screen,
      begun: false,
      collapseTo,
      stopEscape: listenForEscape(cancel),
    };
  }

  function moveSelected(e: BoardPointerEvent, d: Extract<Drag, { kind: "move" }>) {
    const dx = e.game.x - d.startGame.x;
    const dy = e.game.y - d.startGame.y;
    store().editBoardItems((items) =>
      items.map((item) => {
        const original = d.originals.get(item.id);
        return original ? roundItem(translateItem(original, dx, dy)) : item;
      }),
    );
  }

  function updateMarquee(e: BoardPointerEvent, d: Extract<Drag, { kind: "marquee" }>) {
    const projection = getBoardProjection();
    if (!projection) return;
    const rect = rectBetween(d.startScreen, e.screen);
    const space = { project: projection.toScreen, scale: projection.scale };
    const hits = getVisibleBoardItems(store()).filter((item) => itemIntersectsScreenRect(item, rect, space));
    store().setSelectedItems([...d.base, ...hits.map((item) => item.id)]);
    useDrawingStore.getState().setMarquee({ a: projection.toGame(d.startScreen), b: e.game });
  }

  return {
    /** Plain drag on empty map pans, except with Shift held, which draws a selection rectangle instead. */
    allowsPan: () => !shiftDown,
    cursor: (): string | undefined => {
      if (drag?.kind === "marquee") return "crosshair";
      if (drag?.kind === "move" || hoverId) return "move";
      return undefined;
    },

    onPointerDown: (e: BoardPointerEvent) => {
      cancel();
      const id =
        e.target && store().board?.items.some((item) => item.id === e.target!.itemId)
          ? e.target.itemId
          : null;
      const additive = e.shiftKey || e.metaKey || e.ctrlKey;

      if (!id) {
        if (e.shiftKey) {
          drag = {
            kind: "marquee",
            startScreen: e.screen,
            base: store().selectedItemIds,
            stopEscape: listenForEscape(cancel),
          };
        } else {
          drag = { kind: "empty", startScreen: e.screen, moved: false };
        }
        return;
      }

      const item = store().board!.items.find((candidate) => candidate.id === id)!;
      if (item.kind === "note" && !additive) {
        const previous = lastNoteClick;
        lastNoteClick = { id, at: e.native.timeStamp, screen: e.screen };
        if (
          previous?.id === id &&
          e.native.timeStamp - previous.at <= DOUBLE_CLICK_MS &&
          !farFrom(previous.screen, e.screen, DOUBLE_CLICK_PX)
        ) {
          lastNoteClick = null;
          store().setSelectedItems([id]);
          startEditingNote(id);
          return;
        }
      }

      const selected = store().selectedItemIds;
      if (additive) {
        store().setSelectedItems(
          selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id],
        );
        return;
      }
      if (selected.includes(id)) {
        startMove(e, selected.length > 1 ? id : null);
      } else {
        store().setSelectedItems([id]);
        startMove(e, null);
      }
    },

    onPointerMove: (e: BoardPointerEvent) => {
      if (!drag) {
        if (e.buttons === 0) hoverId = e.target?.itemId ?? null;
        return;
      }
      if ((e.buttons & 1) === 0) return;
      if (drag.kind === "empty") {
        if (farFrom(drag.startScreen, e.screen, DRAG_THRESHOLD_PX)) drag.moved = true;
      } else if (drag.kind === "marquee") {
        if (farFrom(drag.startScreen, e.screen, DRAG_THRESHOLD_PX)) updateMarquee(e, drag);
      } else {
        if (!drag.begun) {
          if (!farFrom(drag.startScreen, e.screen, DRAG_THRESHOLD_PX)) return;
          drag.begun = true;
          store().beginBoardGesture();
        }
        moveSelected(e, drag);
      }
    },

    onPointerUp: (e: BoardPointerEvent) => {
      const d = drag;
      if (!d) return;
      if (d.kind === "move") {
        if (d.begun) {
          moveSelected(e, d);
          store().endBoardGesture();
        } else if (d.collapseTo) {
          store().setSelectedItems([d.collapseTo]);
        }
      } else if (d.kind === "marquee") {
        if (farFrom(d.startScreen, e.screen, DRAG_THRESHOLD_PX)) updateMarquee(e, d);
      } else if (d.kind === "empty" && !d.moved && !farFrom(d.startScreen, e.screen, DRAG_THRESHOLD_PX)) {
        store().setSelectedItems([]);
      }
      end();
    },

    onPointerCancel: () => {
      cancel();
    },
  };
}
