import { gameToPixel, pixelToGame, type GamePoint } from "@/maps";
import { MAP_IMAGE_SIZE, stagePixelsPerGameUnit } from "@/board/stage/boardView";
import { getStageForExport } from "@/board/stage/exportStage";
import { resolveBoardMap } from "@/board/stage/useBoardMap";
import { localToScreen, screenToLocal, type Point } from "@/board/stage/viewMath";
import { useAppStore } from "@/store";
import type { GamePlane } from "./tokenGeometry";

/** The board as the store describes it right now: enough to convert points outside a Konva layer. */
export interface BoardFrame extends GamePlane {
  viewRotation: number;
  stagePerGameUnit: number;
  /** CSS pixels from the stage's top left -> game. */
  screenToGame: (screen: Point) => GamePoint;
  /** Game -> CSS pixels from the stage's top left. */
  gameToScreen: (point: GamePoint) => Point;
}

/** Null while the board has no known map. Built from public state only (store view and map metadata). */
export function getBoardFrame(): BoardFrame | null {
  const { board, view } = useAppStore.getState();
  const map = resolveBoardMap(board);
  if (!map) return null;
  const gameToStage = (point: GamePoint): Point => {
    const { px, py } = gameToPixel(map, point, MAP_IMAGE_SIZE);
    return { x: px, y: py };
  };
  const stageToGame = (point: Point): GamePoint =>
    pixelToGame(map, { px: point.x, py: point.y }, MAP_IMAGE_SIZE);
  return {
    gameToStage,
    stageToGame,
    viewRotation: view.rotation,
    stagePerGameUnit: stagePixelsPerGameUnit(map),
    screenToGame: (screen) => stageToGame(screenToLocal(view, screen)),
    gameToScreen: (point) => localToScreen(view, gameToStage(point)),
  };
}

/** A point of the browser window (a drop, a click) in CSS pixels from the board stage's top left; null without a stage. */
export function clientToScreen(client: { clientX: number; clientY: number }): Point | null {
  const stage = getStageForExport();
  if (!stage) return null;
  const rect = stage.container().getBoundingClientRect();
  return { x: client.clientX - rect.left, y: client.clientY - rect.top };
}

/** A point of the browser window in game coordinates; null without a board, a map or a stage. */
export function clientToGame(client: { clientX: number; clientY: number }): GamePoint | null {
  const screen = clientToScreen(client);
  const frame = getBoardFrame();
  return screen && frame ? frame.screenToGame(screen) : null;
}
