import type Konva from "konva";
import type { GamePoint } from "@/maps";
import type { Point } from "./viewMath";

/** The Konva attribute a layer sets on a node to say "this node is board item X". See {@link boardItem}. */
export const BOARD_ITEM_ATTR = "boardItemId";

/**
 * Marks a Konva node (or group) as a board item so tools can tell what is under the pointer:
 * `<Circle {...boardItem(token.id)} ... />`. The id is the item's `id` in the BoardDoc. Put it on the outermost node of
 * the item; the stage walks up from the hit shape to the first node that carries one.
 */
export function boardItem(itemId: string): { [BOARD_ITEM_ATTR]: string } {
  return { [BOARD_ITEM_ATTR]: itemId };
}

/** What is under the pointer: the item id and the Konva node that carries it. */
export interface BoardTarget {
  itemId: string;
  node: Konva.Node;
}

/** Walks up from a hit shape to the nearest node marked with {@link boardItem}; null when it hit no item. */
export function findBoardTarget(hit: Konva.Node | null | undefined): BoardTarget | null {
  let node: Konva.Node | null | undefined = hit;
  while (node) {
    const itemId: unknown = node.getAttr(BOARD_ITEM_ATTR);
    if (typeof itemId === "string" && itemId !== "") return { itemId, node };
    // Stop at the stage: it has no parent and is never an item.
    node = node.getParent();
  }
  return null;
}

/** What a tool's pointer handlers receive. The stage has already converted the position. */
export interface BoardPointerEvent {
  /** The pointer in game coordinates (what BoardDoc and MatchTimeline store). */
  game: GamePoint;
  /** The pointer in stage-local coordinates: pixels of the unrotated 1024 x 1024 map frame the layers draw in. */
  stage: Point;
  /** The pointer in CSS pixels from the top left of the board stage. */
  screen: Point;
  /** `PointerEvent.button`: 0 primary, 1 middle, 2 secondary. The stage forwards the primary button only. */
  button: number;
  /** `PointerEvent.buttons` bitmask; 0 on a hover move. */
  buttons: number;
  pointerId: number;
  pointerType: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  /** The item under the pointer. Fixed for a whole press (down, moves, up); on a hover move it is what is hovered. */
  target: BoardTarget | null;
  /** Screen pixels per stage-local pixel right now. */
  scale: number;
  /** Game-unit length of `lengthPx` screen pixels at the current zoom (for hit slop, simplification, snapping). */
  pxToGame: (lengthPx: number) => number;
  /** The browser event, for pressure, tilt or `getCoalescedEvents()`. */
  native: PointerEvent;
}

export type BoardPointerHandler = (event: BoardPointerEvent) => void;

/** The part of a tool definition the stage uses. `ToolDefinition` (shell/ToolRail) extends it. */
export interface BoardPointerTool {
  /** Called on the primary button's press on the map. */
  onPointerDown?: BoardPointerHandler;
  /** Called for every move: while pressed (a drag) and while hovering with no button. */
  onPointerMove?: BoardPointerHandler;
  onPointerUp?: BoardPointerHandler;
  /** The press was interrupted (second finger, tool switched, the browser took the pointer). No up follows. */
  onPointerCancel?: BoardPointerHandler;
  /** CSS cursor over the map while this tool is active. Default: `grab` for a tool that allows pan, else `default`. */
  cursor?: string;
  /** Plain drag on empty map (no item under the pointer) also pans the view. Space-drag and middle-drag always pan. */
  allowsPan?: boolean;
}
