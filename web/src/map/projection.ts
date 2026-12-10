import { gameToNormalized, normalizedToGame } from "./coordinates";
import { getOrientation, rotateNormalized } from "./orientation";
import type { Side } from "./orientation";
import type { GamePoint, MapInfo } from "./types";

export const MAP_SIZE = 1024;

/** SVG units in the shared viewBox. The browser fits this square inside the available space. */
export function mapProjection(map: MapInfo, side: Side) {
  const { rotation } = getOrientation(map, side);
  function project(point: GamePoint) {
    const { nx, ny } = rotateNormalized(gameToNormalized(map, point), rotation);
    return { x: nx * MAP_SIZE, y: ny * MAP_SIZE };
  }
  const inverseRotation = ((360 - rotation) % 360) as typeof rotation;
  function unproject(point: GamePoint) {
    return normalizedToGame(map, rotateNormalized({ nx: point.x / MAP_SIZE, ny: point.y / MAP_SIZE }, inverseRotation));
  }
  return { rotation, project, unproject };
}

export type MapProjection = ReturnType<typeof mapProjection>;
