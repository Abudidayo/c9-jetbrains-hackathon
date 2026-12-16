import type { NormalizedPoint } from "./types";

export type Side = "attacker" | "defender";
/** Clockwise rotation of the map image, in degrees, about the centre of the square image. */
export type Rotation = 0 | 180;

/**
 * How the map image is turned for the side the coach views it from, as on the prototype's board: the attacker side
 * shows the image as it comes, and the defender side turns it half round. The same on every map.
 */
export function viewRotation(side: Side): Rotation {
  return side === "attacker" ? 0 : 180;
}

/**
 * A normalized image point as it appears after the image is rotated clockwise about its centre. The result is again a
 * 0..1 fraction of the (square) rotated image. `rotation` 0 returns the point as is.
 */
export function rotateNormalized(point: NormalizedPoint, rotation: Rotation): NormalizedPoint {
  return rotation === 0 ? { nx: point.nx, ny: point.ny } : { nx: 1 - point.nx, ny: 1 - point.ny };
}
