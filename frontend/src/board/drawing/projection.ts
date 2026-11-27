import type { GamePoint, Rotation } from "@/maps";
import { createGeometry, stagePixelsPerGameUnit, type BoardGeometry } from "@/board/stage/boardView";
import { resolveBoardMap, sideOf } from "@/board/stage/useBoardMap";
import {
  localToScreen,
  rotateVector,
  screenToLocal,
  type Point,
  type ViewTransform,
} from "@/board/stage/viewMath";
import { useAppStore } from "@/store";

/**
 * Game <-> screen conversions for code that runs outside a layer (keyboard handlers, hit tests, the note editor), where
 * `useBoardGeometry()` is not available. Built from the store's board and view, so it always matches what is drawn.
 */
export interface BoardProjection {
  /** Screen pixels per stage-local pixel. */
  scale: number;
  rotation: Rotation;
  toStage: (point: GamePoint) => Point;
  /** CSS pixels from the top left of the stage. */
  toScreen: (point: GamePoint) => Point;
  toGame: (screen: Point) => GamePoint;
  /** A vector of screen pixels as a vector in game units (what "up on screen" is in the game's axes). */
  screenVectorToGame: (dx: number, dy: number) => GamePoint;
  /** Game-unit length of `lengthPx` screen pixels. */
  pxToGame: (lengthPx: number) => number;
}

export function createProjection(geometry: BoardGeometry, view: ViewTransform): BoardProjection {
  const perGame = stagePixelsPerGameUnit(geometry.map);
  const centre: Point = { x: 512, y: 512 };
  const centreGame = geometry.stageToGame(centre);
  return {
    scale: view.scale,
    rotation: view.rotation,
    toStage: geometry.gameToStage,
    toScreen: (point) => localToScreen(view, geometry.gameToStage(point)),
    toGame: (screen) => geometry.stageToGame(screenToLocal(view, screen)),
    screenVectorToGame: (dx, dy) => {
      const stage = rotateVector({ x: dx / view.scale, y: dy / view.scale }, -view.rotation);
      const moved = geometry.stageToGame({ x: centre.x + stage.x, y: centre.y + stage.y });
      return { x: moved.x - centreGame.x, y: moved.y - centreGame.y };
    },
    pxToGame: (lengthPx) => lengthPx / view.scale / perGame,
  };
}

const NO_IMAGE = { image: null, status: "loading" } as const;
let cached: { key: unknown[]; geometry: BoardGeometry } | null = null;

/** The projection of the board in the store, or null while the board's map is unknown. */
export function getBoardProjection(): BoardProjection | null {
  const { board, view } = useAppStore.getState();
  const map = resolveBoardMap(board);
  if (!board || !map) return null;
  const key = [map, board.orientation, view.rotation];
  if (!cached || cached.key.some((value, i) => value !== key[i])) {
    cached = { key, geometry: createGeometry(map, sideOf(board.orientation), view.rotation, NO_IMAGE) };
  }
  return createProjection(cached.geometry, view);
}
