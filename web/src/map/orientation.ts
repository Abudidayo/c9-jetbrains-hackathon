import { calloutDisplayName } from "./callouts";
import { gameToNormalized } from "./coordinates";
import type { MapInfo, NormalizedPoint } from "./types";

export type Side = "attacker" | "defender";
/** Clockwise rotation of the map image, in degrees, about the centre of the square image. */
export type Rotation = 0 | 90 | 180 | 270;

export interface Orientation {
  rotation: Rotation;
  /**
   * `false` when the map lacks the "Attacker Side Spawn" or "Defender Side Spawn" callout (or both sit on the same
   * spot). Nothing then says where either spawn is, so the view cannot be put on a side: both sides show the image as
   * it comes (rotation 0) rather than claim a spawn is at the bottom.
   */
  derivedFromSpawns: boolean;
}

const ATTACKER_SPAWN = "Attacker Side Spawn";
const DEFENDER_SPAWN = "Defender Side Spawn";

const halfRound = (rotation: Rotation) => ((rotation + 180) % 360) as Rotation;

/**
 * How to rotate the map image so the spawns are always at the top and bottom of the screen, never left and right, with
 * the chosen side's spawn at the bottom (DECISIONS D-043).
 *
 * Rule: take the vector from the defender spawn to the attacker spawn in the image (normalized, y down) and snap its
 * dominant axis to a screen direction. The attacker view rotates the image clockwise by the turn that makes that
 * vector point down: 0 when it already points down, 90 when it points right, 180 when up, 270 when left. The
 * defender view is the attacker view turned by 180. The spawn callouts come from valorant-api.com, and the images
 * differ per map (Ascent has the attackers on the right, Bind at the bottom, Icebox on the left), so nothing is
 * assumed about a map that is not in its callouts.
 */
export function getOrientation(map: MapInfo, side: Side): Orientation {
  const attacker = map.callouts.find((callout) => calloutDisplayName(callout) === ATTACKER_SPAWN);
  const defender = map.callouts.find((callout) => calloutDisplayName(callout) === DEFENDER_SPAWN);
  const from = defender && gameToNormalized(map, defender);
  const to = attacker && gameToNormalized(map, attacker);
  if (!from || !to || (from.nx === to.nx && from.ny === to.ny)) {
    return { rotation: 0, derivedFromSpawns: false };
  }

  const dx = to.nx - from.nx;
  const dy = to.ny - from.ny;
  const attackerRotation: Rotation = Math.abs(dy) >= Math.abs(dx) ? (dy >= 0 ? 0 : 180) : dx > 0 ? 90 : 270;
  return { rotation: side === "attacker" ? attackerRotation : halfRound(attackerRotation), derivedFromSpawns: true };
}

/**
 * A normalized image point as it appears after the image is rotated clockwise about its centre. The result is again a
 * 0..1 fraction of the (square) rotated image. Exact for the four rotations; `rotation` 0 returns the point as is.
 */
export function rotateNormalized(point: NormalizedPoint, rotation: Rotation): NormalizedPoint {
  switch (rotation) {
    case 0:
      return { nx: point.nx, ny: point.ny };
    case 90:
      return { nx: 1 - point.ny, ny: point.nx };
    case 180:
      return { nx: 1 - point.nx, ny: 1 - point.ny };
    case 270:
      return { nx: point.ny, ny: 1 - point.nx };
  }
}

/** The turn that undoes `rotation`. */
export function turnedBack(rotation: Rotation): Rotation {
  return ((360 - rotation) % 360) as Rotation;
}
