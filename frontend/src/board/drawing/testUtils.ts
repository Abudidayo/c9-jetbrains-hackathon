import type { BoardDoc, Drawing, Note, Token } from "@/contract/board-doc";
import { validateBoardDoc } from "@/contract/validate";
import type { Rotation } from "@/maps";
import type { BoardPointerEvent } from "@/board/stage/boardPointer";
import type { Point } from "@/board/stage/viewMath";
import { useAppStore } from "@/store";
import { DEFAULT_COLOR, DEFAULT_WIDTH, useDrawingStore } from "./drawingStore";
import { getBoardProjection } from "./projection";

export const VIEWPORT = { width: 900, height: 600 };

/** A fresh store (empty Ascent board) with the stage measured and the map fitted at `rotation`. */
export function resetBoard(rotation: Rotation = 0): void {
  useAppStore.setState(useAppStore.getInitialState(), true);
  useDrawingStore.setState({ color: DEFAULT_COLOR, width: DEFAULT_WIDTH, noteEditor: null, marquee: null });
  useAppStore.getState().setViewport(VIEWPORT);
  useAppStore.getState().resetView(rotation);
}

/** A pointer event at a screen position, with game coordinates worked out from the current view like the stage does. */
export function pointerAt(
  screen: Point,
  init: Partial<
    Pick<BoardPointerEvent, "buttons" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey" | "target">
  > & {
    timeStamp?: number;
  } = {},
): BoardPointerEvent {
  const projection = getBoardProjection();
  if (!projection) throw new Error("no board projection");
  const { timeStamp = 0, ...rest } = init;
  return {
    game: projection.toGame(screen),
    stage: { x: 0, y: 0 },
    screen,
    button: 0,
    buttons: 1,
    pointerId: 1,
    pointerType: "mouse",
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    target: null,
    scale: projection.scale,
    pxToGame: projection.pxToGame,
    native: { timeStamp } as PointerEvent,
    ...rest,
  };
}

/** A target as the stage reports it for a press on a board item. */
export const targetOf = (itemId: string) => ({ itemId, node: {} as never });

export function addItems(...items: BoardDoc["items"]): void {
  useAppStore.getState().addBoardItems(items);
  // Setup is not part of what a test measures: start with a clean history.
  useAppStore.setState({ boardPast: [], boardFuture: [] });
}

export const items = () => useAppStore.getState().board!.items;
export const drawings = () => items().filter((item): item is Drawing => item.kind === "drawing");
export const notes = () => items().filter((item): item is Note => item.kind === "note");
export const undoSteps = () => useAppStore.getState().boardPast.length;
export const selected = () => useAppStore.getState().selectedItemIds;

/** Throws unless the board in the store is a schema-valid BoardDoc. */
export function expectValidBoard(): void {
  const result = validateBoardDoc(useAppStore.getState().board);
  if (!result.ok) throw new Error(`board is not schema-valid: ${result.errors.join("; ")}`);
}

export function token(id: string, x: number, y: number): Token {
  return {
    kind: "token",
    id,
    token_type: "agent",
    agent: { id: "add6443a-41bd-e414-f6ad-e58d267f4e95", name: "Jett" },
    ability: null,
    side: "attack",
    x,
    y,
    rotation_deg: 0,
    pin: null,
  };
}

export function note(id: string, x: number, y: number, text = "Hold"): Note {
  return { kind: "note", id, text, x, y, color: "#FFFFFF", pin: null };
}

export function drawing(id: string, shape: Drawing["shape"], points: number[], color = "#FF4655"): Drawing {
  return { kind: "drawing", id, shape, points: points as Drawing["points"], color, width: 5, pin: null };
}

/** The screen position of a game point, for aiming a test pointer at an item. */
export function screenOf(point: { x: number; y: number }): Point {
  return getBoardProjection()!.toScreen(point);
}
