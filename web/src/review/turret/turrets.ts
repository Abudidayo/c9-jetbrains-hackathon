// Killjoy's Turret on the Replay map (D-050). The feed never records where a Turret sits, which way it faces, or when
// it is picked up or destroyed. A use of the ability gives only where Killjoy stood and, sometimes, the way she aimed.
// So the mark stands where she stood, for the rest of the round, until her next Turret takes its place: she has one at
// a time. Its facing is her aim when it is recorded, else the way with the most open floor around that spot.

import type { components } from "../../api/schema";
import { timestampMicros } from "../../api/timestamps";
import { gameToNormalized, normalizedToGame } from "../../map/coordinates";
import { onFloor, type Floor } from "../../map/floor";
import type { Timeline } from "../../map/frame";
import { playerName } from "../../map/playerDisplay";
import { MAP_SIZE } from "../../map/projection";
import type { GamePoint, MapInfo } from "../../map/types";

type Cast = components["schemas"]["Cast"];

/** What the tooltip and the Map key say about every Turret mark. */
export const TURRET_NOTE = "Turret: placed from where Killjoy stood; facing is her aim, or estimated from the walls "
  + "when her aim isn't recorded. The game data doesn't record where it sits or when it's destroyed.";

export const isTurret = (id: string) => id.toLowerCase().replace(/[^a-z0-9]/g, "") === "turret";

/** A Turret put down by one player, from its use until the player's next one, in microseconds. */
export interface TurretPlacement {
  cast: Cast;
  playerId: string;
  name: string;
  /** Undefined when neither the round's players nor its roster say which team the player is on. */
  team: "coach" | "opponent" | undefined;
  agent: string | null;
  from: number;
  /** When the next Turret replaces this one or the round ends. Infinity only when neither time is known. */
  until: number;
}

/**
 * Every timed use of the Turret in the round, each lasting until the same player's next one. A use whose time is not
 * recorded can't be put on the round's clock, so it neither shows nor ends another. A use with no recorded position
 * still ends the one before it: the player picked that one up or put a new one down.
 */
export function turretPlacements(timeline: Timeline, coachTeamId: string, endedAt?: string | null): TurretPlacement[] {
  const end = endedAt ? timestampMicros(endedAt) : NaN;
  const players = new Map((timeline.players ?? []).map(player => [player.player_id, player]));
  const roster = new Map(timeline.roster?.map(player => [player.player_id, player]));
  const uses = (timeline.events ?? []).filter((event): event is Cast =>
    event.kind === "cast" && event.time_recorded && isTurret(event.ability_id))
    .map(cast => ({ cast, at: timestampMicros(cast.at) }))
    .filter(({ at }) => Number.isFinite(at))
    .sort((a, b) => a.at - b.at);
  return uses.map(({ cast, at }, index) => {
    const next = uses.slice(index + 1).find(other => other.cast.player_id === cast.player_id);
    const sample = players.get(cast.player_id);
    const listed = roster.get(cast.player_id);
    const teamId = sample?.team_id || listed?.team_id;
    const team = !teamId ? undefined : teamId === coachTeamId ? "coach" : "opponent";
    const until = Math.min(next?.at ?? Infinity, Number.isFinite(end) ? end : Infinity);
    return { cast, playerId: cast.player_id, name: playerName(sample?.name?.trim() || listed?.name), team,
      agent: sample?.agent ?? null, from: at, until };
  });
}

/** The Turrets standing at a moment of the round: placed by then, and not yet replaced by the player's next one. */
export const turretsAt = <T extends TurretPlacement>(placements: readonly T[], now: number) =>
  placements.filter(({ from, until }) => from <= now && now < until);

// Rays from the spot, every 5 degrees, each stopped by the first wall or by this reach. Further floor would make a long
// corridor outweigh the walls right beside the Turret.
const RAYS = 72;
const REACH_GAME_UNITS = 2500;
// Below this share of the rays' total length, the open floor pulls no clear way: the spot is open all round, or walled
// in evenly, and the facing is unknown.
const CLEAR_PULL = .15;
// A passage must add meaningful depth beyond the central wall. Ignore small far-wall
// variations (one tenth of the open distance) and offsets below the map resolution.
const PASSAGE_DEPTH_RATIO = .1;

/**
 * The way with the most open floor around a spot, away from the nearest walls, as a direction in game units: what a
 * Turret put down with its back to a wall faces. Read from the map picture's floor before the map is turned, so it is
 * the same whichever way the map is shown. Null when the spot is not on the picture's floor or no way is clearly the
 * most open.
 */
export function estimateFacing(point: GamePoint, map: MapInfo, floor: Floor): GamePoint | null {
  const { nx, ny } = gameToNormalized(map, point);
  const origin = { x: nx * MAP_SIZE, y: ny * MAP_SIZE };
  if (!onFloor(origin, floor, 0)) return null;
  const step = MAP_SIZE / floor.size;
  const unitsPerGameUnit = MAP_SIZE * (Math.abs(map.xMultiplier) + Math.abs(map.yMultiplier)) / 2;
  const reach = REACH_GAME_UNITS * unitsPerGameUnit;
  function clearDistance(dx: number, dy: number, length = 0, limit = reach) {
    while (length + step <= limit
      && onFloor({ x: origin.x + dx * (length + step), y: origin.y + dy * (length + step) }, floor, 0)) length += step;
    return length;
  }
  const rays: { dx: number; dy: number; length: number }[] = [];
  let squaredLengths = 0;
  let pullX = 0;
  let pullY = 0;
  let total = 0;
  for (let ray = 0; ray < RAYS; ray++) {
    const angle = ray / RAYS * 2 * Math.PI;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const length = clearDistance(dx, dy);
    rays.push({ dx, dy, length });
    squaredLengths += length * length;
    pullX += dx * length;
    pullY += dy * length;
    total += length;
  }
  const pull = Math.hypot(pullX, pullY);
  if (total === 0 || pull < CLEAR_PULL * total) return null;
  // Opposite corridor ends can cancel and leave a pull into the side wall. Compare the space straight
  // ahead with the average visible floor per angular slice (area grows with squared distance), so one
  // long ray cannot veto a much wider opening.
  const aheadDistance = clearDistance(pullX / pull, pullY / pull);
  if (aheadDistance === 0 || (aheadDistance + step) ** 2 < squaredLengths / RAYS) return null;
  // When passages on both sides continue past the wall straight ahead, their average points
  // between them. Compare forward progress, so long sideways rays in a T-junction don't count.
  const threshold = aheadDistance + Math.max(step, aheadDistance * PASSAGE_DEPTH_RATIO);
  let left = false;
  let right = false;
  for (const { dx, dy, length } of rays) {
    const forward = (dx * pullX + dy * pullY) / pull;
    if (length * forward <= aheadDistance) continue;
    // The 25 m limit bounds the pull. If a ray reached that limit beyond the central wall,
    // check just enough more floor to distinguish a passage from a shallow recess.
    const depth = length + step > reach && length * forward <= threshold
      ? clearDistance(dx, dy, length, threshold / forward + step)
      : length;
    if (depth * forward <= threshold) continue;
    if (dx * pullY < dy * pullX) left = true;
    else right = true;
    if (left && right) return null;
  }
  const from = normalizedToGame(map, { nx, ny });
  const ahead = normalizedToGame(map, { nx: nx + pullX / pull / MAP_SIZE,
    ny: ny + pullY / pull / MAP_SIZE });
  const length = Math.hypot(ahead.x - from.x, ahead.y - from.y);
  return { x: (ahead.x - from.x) / length, y: (ahead.y - from.y) / length };
}

export type TurretFacing =
  | { kind: "aimed"; direction: GamePoint }
  | { kind: "estimated"; direction: GamePoint }
  | { kind: "unknown" };

/** Killjoy's recorded aim at the use, else the most open way from where she stood, else unknown. */
export function turretFacing(cast: Cast, map: MapInfo | undefined, floor: Floor | null): TurretFacing {
  const aim = cast.cast_direction;
  if (cast.cast_position && aim && (aim.x || aim.y)) return { kind: "aimed", direction: aim };
  const estimate = cast.cast_position && map && floor ? estimateFacing(cast.cast_position, map, floor) : null;
  return estimate ? { kind: "estimated", direction: estimate } : { kind: "unknown" };
}

export const facingWords: Record<TurretFacing["kind"], string> = {
  aimed: "facing the way she aimed",
  estimated: "facing estimated from the walls",
  unknown: "facing unknown",
};
