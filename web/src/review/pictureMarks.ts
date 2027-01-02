import { timestampMicros } from "../api/timestamps";
import type { BoardBox } from "../map";
import { isPlacedAway, screenDeploys } from "../map/abilities";
import type { RoundFrame, Timeline } from "../map/frame";
import type { MapProjection } from "../map/projection";
import type { GamePoint } from "../map/types";
import { SECONDS_VISIBLE } from "./RecentCasts";
import { isTurret, turretsAt, type TurretPlacement } from "./turret/turrets";

/** Which kinds of mark a picture of the Replay's map draws, so its key explains those and no others. */
export interface PictureMarks {
  death: boolean;
  /** A tag where a player cast, and one for utility placed away from them. */
  solid: boolean;
  afar: boolean;
  /** Where a Toxic Screen was sent out from, and its reach when its aim is known. */
  kept: boolean;
  aimed: boolean;
  turret: boolean;
}

/**
 * The marks a picture shows at its moment, inside its box (`region`) or on the whole map: a death's X, the cast tags
 * as `RecentCasts` draws them then, and the Turrets standing then.
 */
export function marksInPicture({ data, frame, now, region, project, turrets }: {
  data: Timeline | null; frame: RoundFrame; now: number; region: BoardBox | undefined;
  project: MapProjection["project"]; turrets: TurretPlacement[];
}): PictureMarks {
  const inside = (point: GamePoint) => {
    if (!region) return true;
    const { x, y } = project(point);
    return x >= region.x && x <= region.x + region.width && y >= region.y && y <= region.y + region.height;
  };
  const deploys = data ? screenDeploys(data) : new Set();
  const casts = (data?.events ?? []).flatMap((event) => {
    if (event.kind !== "cast" || !event.time_recorded || !event.cast_position || isTurret(event.ability_id)) return [];
    const age = (now - timestampMicros(event.at)) / 1_000_000;
    const kept = deploys.has(event);
    return age >= 0 && (age < SECONDS_VISIBLE || kept) && inside(event.cast_position) ? [{ event, kept }] : [];
  });
  return {
    death: frame.players.some((player) => player.alive === false && player.position && inside(player.position)),
    solid: casts.some(({ event }) => !isPlacedAway(event.ability_id)),
    afar: casts.some(({ event }) => isPlacedAway(event.ability_id)),
    kept: casts.some(({ kept }) => kept),
    aimed: casts.some(({ event, kept }) => kept && event.cast_direction),
    turret: turretsAt(turrets, now).some(({ cast }) => cast.cast_position && inside(cast.cast_position)),
  };
}
