import { createContext, useContext, useMemo } from "react";
import {
  gameToPixel,
  pixelToGame,
  type GamePoint,
  type ImageSize,
  type MapImageState,
  type MapInfo,
  type Rotation,
} from "@/maps";
import { useAppStore } from "@/store";
import { MAP_SIZE, type Point } from "./viewMath";

/** The map frame every layer draws in: a square of MAP_SIZE stage-local pixels. */
export const MAP_IMAGE_SIZE: ImageSize = { width: MAP_SIZE, height: MAP_SIZE };

/**
 * What a layer needs to place things on the map. Nothing in it changes while the user pans or zooms (the layers
 * carry that transform), so a component that uses only this does not re-render on every wheel event. A component that
 * also needs the zoom uses {@link useBoardView}.
 *
 * Stage-local coordinates are pixels of the unrotated map frame, 0..1024 on both axes. A node placed at
 * `gameToStage(p)` inside a layer sits at game point `p` whatever the pan, zoom and rotation.
 */
export interface BoardGeometry {
  map: MapInfo;
  /** The side the board is viewed from. */
  side: "attacker" | "defender";
  /** Always 1024 x 1024: the image is scaled to this frame whatever its natural size. */
  imageSize: ImageSize;
  /** Clockwise rotation of the map, in degrees. The layers are rotated by this. */
  rotation: Rotation;
  /** Rotation that cancels the map's, for labels and icons that must stay upright: `<Group rotation={uprightRotation}>`. */
  uprightRotation: number;
  /** The map image state (loading, loaded, failed), loaded once for the whole stage. */
  mapImage: MapImageState;
  gameToStage: (point: GamePoint) => Point;
  stageToGame: (point: Point) => GamePoint;
  /** The current scale (screen px per stage-local px), read without subscribing. For event handlers. */
  getScale: () => number;
}

export interface BoardView extends BoardGeometry {
  /** Screen pixels per stage-local pixel. Changes on every zoom step: prefer `<ScreenAnchor>` for fixed-size things. */
  scale: number;
  /** Stage-local length that is `lengthPx` screen pixels at the current zoom: a node that stays N px big. */
  pxToStage: (lengthPx: number) => number;
  /** Game-unit length that is `lengthPx` screen pixels at the current zoom. */
  pxToGame: (lengthPx: number) => number;
}

/** Stage-local pixels per game unit on this map (the two axes use the same multiplier in practice; use the mean). */
export function stagePixelsPerGameUnit(map: MapInfo): number {
  return (MAP_SIZE * (Math.abs(map.xMultiplier) + Math.abs(map.yMultiplier))) / 2;
}

export function createGeometry(
  map: MapInfo,
  side: "attacker" | "defender",
  rotation: Rotation,
  mapImage: MapImageState,
  getScale: () => number = () => 1,
): BoardGeometry {
  return {
    map,
    side,
    imageSize: MAP_IMAGE_SIZE,
    rotation,
    uprightRotation: rotation === 0 ? 0 : -rotation,
    mapImage,
    gameToStage: (point) => {
      const { px, py } = gameToPixel(map, point, MAP_IMAGE_SIZE);
      return { x: px, y: py };
    },
    stageToGame: (point) => pixelToGame(map, { px: point.x, py: point.y }, MAP_IMAGE_SIZE),
    getScale,
  };
}

export function createBoardView(geometry: BoardGeometry, scale: number): BoardView {
  const perGame = stagePixelsPerGameUnit(geometry.map);
  return {
    ...geometry,
    scale,
    pxToStage: (lengthPx) => lengthPx / scale,
    pxToGame: (lengthPx) => lengthPx / scale / perGame,
  };
}

export const BoardGeometryContext = createContext<BoardGeometry | null>(null);

/** Map, rotation and the game/stage conversions. Does not change on pan or zoom. Only inside the stage's layers. */
export function useBoardGeometry(): BoardGeometry {
  const geometry = useContext(BoardGeometryContext);
  if (!geometry) throw new Error("useBoardGeometry must be used inside a board layer (inside <BoardStage>).");
  return geometry;
}

/** The geometry plus the zoom. Re-renders when the zoom changes, at most once per frame. */
export function useBoardView(): BoardView {
  const geometry = useBoardGeometry();
  const scale = useAppStore((state) => state.view.scale);
  return useMemo(() => createBoardView(geometry, scale), [geometry, scale]);
}
