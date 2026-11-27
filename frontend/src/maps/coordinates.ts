import type { GamePoint, ImageSize, MapInfo, NormalizedPoint, PixelPoint } from "./types";

// Game coordinates to the map image, as valorant-api.com defines them. The game's axes are swapped relative to the
// image: the game's y runs across the image (left to right) and the game's x runs down it.
//
//   nx = gameY * xMultiplier + xScalarToAdd        (fraction of the image width, 0 = left)
//   ny = gameX * yMultiplier + yScalarToAdd        (fraction of the image height, 0 = top)
//
// This module is the only place in the app that does this conversion. Points outside the map give values outside
// 0..1; they are not clamped, so callers can tell.

export function gameToNormalized(map: MapInfo, point: GamePoint): NormalizedPoint {
  return {
    nx: point.y * map.xMultiplier + map.xScalarToAdd,
    ny: point.x * map.yMultiplier + map.yScalarToAdd,
  };
}

/** The exact inverse of {@link gameToNormalized}. */
export function normalizedToGame(map: MapInfo, point: NormalizedPoint): GamePoint {
  return {
    x: (point.ny - map.yScalarToAdd) / map.yMultiplier,
    y: (point.nx - map.xScalarToAdd) / map.xMultiplier,
  };
}

/** Pixel position inside an image of the given size (the image drawn unrotated at its natural orientation). */
export function gameToPixel(map: MapInfo, point: GamePoint, imageSize: ImageSize): PixelPoint {
  const { nx, ny } = gameToNormalized(map, point);
  return { px: nx * imageSize.width, py: ny * imageSize.height };
}

/** The exact inverse of {@link gameToPixel}. */
export function pixelToGame(map: MapInfo, pixel: PixelPoint, imageSize: ImageSize): GamePoint {
  return normalizedToGame(map, { nx: pixel.px / imageSize.width, ny: pixel.py / imageSize.height });
}
