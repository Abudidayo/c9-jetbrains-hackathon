import type { Token } from "@/contract/board-doc";
import type { GamePoint } from "@/maps";
import { rotateVector, type Point } from "@/board/stage/viewMath";
import { DEFAULT_CONE_ANGLE_DEG, getAbilityShape, isDirectional, type AbilityShape } from "./abilityShapes";

// Pure geometry for tokens. `rotation_deg` is an angle in GAME space: 0 points along game +x, positive turns towards
// game +y (on every map this is "up" on the unrotated map image, turning clockwise). It is stored relative to the map,
// so a wall keeps pointing at the same map feature when the view flips sides.

export interface GamePlane {
  gameToStage: (point: GamePoint) => Point;
  stageToGame: (point: Point) => GamePoint;
}

const RAD = Math.PI / 180;

/** The shape of a token's ability; `none` for agent tokens and unknown abilities. */
export function tokenShape(token: Token): AbilityShape {
  return token.token_type === "ability"
    ? getAbilityShape(token.agent.name, token.ability?.slot)
    : getAbilityShape("", null);
}

export function hasDirection(token: Token): boolean {
  return isDirectional(tokenShape(token));
}

export const normalizeDegrees = (deg: number): number => ((deg % 360) + 360) % 360;

/** Rotation stored in a token: wrapped to [0, 360) and rounded to a tenth of a degree. */
export const storedRotation = (deg: number): number => normalizeDegrees(Math.round(deg * 10) / 10) % 360;

/** The angle (game space) of the line from `from` to `to`. */
export function angleBetween(from: GamePoint, to: GamePoint): number {
  return normalizeDegrees(Math.atan2(to.y - from.y, to.x - from.x) / RAD);
}

/** Snap to a multiple of `step` degrees. */
export const snapDegrees = (deg: number, step = 15): number =>
  normalizeDegrees(Math.round(deg / step) * step);

const gameDirection = (deg: number): GamePoint => ({ x: Math.cos(deg * RAD), y: Math.sin(deg * RAD) });

/** `from` moved `distance` game units along `deg`. */
export function pointAlong(from: GamePoint, deg: number, distance: number): GamePoint {
  const d = gameDirection(deg);
  return { x: from.x + d.x * distance, y: from.y + d.y * distance };
}

/** Unit vector, in stage-local pixels, of a game-space direction. */
export function stageDirection(plane: GamePlane, origin: GamePoint, deg: number): Point {
  const a = plane.gameToStage(origin);
  const b = plane.gameToStage(pointAlong(origin, deg, 1000));
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
}

/** Unit vector in SCREEN pixels of a game-space direction, for the view's clockwise rotation. */
export function screenDirection(
  plane: GamePlane,
  origin: GamePoint,
  deg: number,
  viewRotation: number,
): Point {
  return rotateVector(stageDirection(plane, origin, deg), viewRotation);
}

/**
 * The game angle that points in a SCREEN direction (a unit vector on screen). Used to give a new wall a sensible
 * default: lying across the screen, or a cone pointing up the screen.
 */
export function gameAngleForScreenDirection(
  plane: GamePlane,
  origin: GamePoint,
  screen: Point,
  viewRotation: number,
): number {
  const stage = rotateVector(screen, -viewRotation);
  const a = plane.gameToStage(origin);
  const target = plane.stageToGame({ x: a.x + stage.x * 100, y: a.y + stage.y * 100 });
  return angleBetween(origin, target);
}

export type AreaGeometry =
  | { kind: "circle"; centre: Point; radius: number }
  | { kind: "line"; from: Point; to: Point }
  | { kind: "cone"; polygon: Point[] };

const CONE_STEPS = 14;

/** The area a token covers, in stage-local pixels (it scales with the map), or null when it has none. */
export function areaGeometry(token: Token, plane: GamePlane, stagePerGameUnit: number): AreaGeometry | null {
  const shape = tokenShape(token);
  const origin = { x: token.x, y: token.y };
  const centre = plane.gameToStage(origin);
  switch (shape.shape) {
    case "circle":
      return { kind: "circle", centre, radius: shape.sizeGameUnits * stagePerGameUnit };
    case "line": {
      const half = shape.sizeGameUnits / 2;
      return {
        kind: "line",
        from: plane.gameToStage(pointAlong(origin, token.rotation_deg + 180, half)),
        to: plane.gameToStage(pointAlong(origin, token.rotation_deg, half)),
      };
    }
    case "cone": {
      const opening = shape.angleDeg ?? DEFAULT_CONE_ANGLE_DEG;
      const polygon = [centre];
      for (let i = 0; i <= CONE_STEPS; i++) {
        const deg = token.rotation_deg - opening / 2 + (opening * i) / CONE_STEPS;
        polygon.push(plane.gameToStage(pointAlong(origin, deg, shape.sizeGameUnits)));
      }
      return { kind: "cone", polygon };
    }
    default:
      return null;
  }
}

/** Screen distance of the rotate handle from the token's centre. */
export const HANDLE_DISTANCE_PX = 44;

/** Offset of the rotate handle from the token centre, in screen pixels. */
export function handleOffset(plane: GamePlane, token: Token, viewRotation: number): Point {
  const dir = screenDirection(plane, { x: token.x, y: token.y }, token.rotation_deg, viewRotation);
  return { x: dir.x * HANDLE_DISTANCE_PX, y: dir.y * HANDLE_DISTANCE_PX };
}
