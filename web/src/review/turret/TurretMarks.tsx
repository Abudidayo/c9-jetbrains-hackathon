import { useMemo } from "react";
import { abilityInfo, getMapByName, mapImageUrl } from "../../map";
import { readFloor } from "../../map/floor";
import type { Timeline } from "../../map/frame";
import type { MapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import { AbilityIcon } from "../utility/AbilityIcon";
import { facingWords, TURRET_NOTE, turretFacing, turretPlacements, turretsAt } from "./turrets";
import "./turret.css";

// The mark is the size of a kept cast tag. The facing is a short cone: a way, never a reach.
const SIZE = 36;
const CONE_LENGTH = 92;
const CONE_HALF_ANGLE = 26 * Math.PI / 180;

interface TurretMarksProps {
  timeline: Timeline;
  mapName: string | null;
  start: number;
  seconds: number;
  coachTeamId: string;
  view: MapProjection;
}

const cone = (() => {
  const x = (CONE_LENGTH * Math.cos(CONE_HALF_ANGLE)).toFixed(2);
  const y = (CONE_LENGTH * Math.sin(CONE_HALF_ANGLE)).toFixed(2);
  return `M0 0L${x} ${-y}A${CONE_LENGTH} ${CONE_LENGTH} 0 0 1 ${x} ${y}Z`;
})();

/**
 * Each Turret standing at this moment of the round (D-050), drawn where Killjoy stood when she put it down and kept
 * until her next Turret or the round's end. Its cone is her recorded aim, solid, or the most open way from that spot,
 * dashed. A Turret with no recorded position is not drawn; the replay lists it as missing.
 */
export function TurretMarks({ timeline, mapName, start, seconds, coachTeamId, view }: TurretMarksProps) {
  const map = getMapByName(mapName);
  const art = useMapImage(mapImageUrl(mapName));
  const floor = useMemo(() => art.image ? readFloor(art.image) : null, [art.image]);
  const placements = useMemo(() => turretPlacements(timeline, coachTeamId).map(placement => ({
    ...placement, facing: turretFacing(placement.cast, map, floor),
    info: abilityInfo(placement.agent, placement.cast.ability_id),
  })), [timeline, coachTeamId, map, floor]);

  const now = start + Math.round(seconds * 1_000_000);
  return (
    <g className="turret-marks">
      {turretsAt(placements, now).map(({ cast, name, team, facing, info }) => {
        if (!cast.cast_position) return null;
        const point = view.project(cast.cast_position);
        let angle: number | null = null;
        if (facing.kind !== "unknown") {
          // Project both ends so that the cone turns with the board and stays on the same map spot.
          const ahead = view.project({ x: cast.cast_position.x + facing.direction.x,
            y: cast.cast_position.y + facing.direction.y });
          angle = Math.atan2(ahead.y - point.y, ahead.x - point.x) * 180 / Math.PI;
        }
        const label = `${name}'s ${info.name}, ${facingWords[facing.kind]}. ${TURRET_NOTE}`;
        return (
          <g key={`${cast.player_id} ${cast.at}`} className="turret-mark" data-team={team} data-facing={facing.kind}
            role="img" aria-label={label}>
            <title>{label}</title>
            {angle !== null && <path className="turret-cone" d={cone}
              transform={`translate(${point.x} ${point.y}) rotate(${angle})`} />}
            <foreignObject x={point.x - SIZE / 2} y={point.y - SIZE / 2} width={SIZE} height={SIZE}
              className="cast-pin" data-afar aria-hidden="true">
              <div className="cast-chip" data-compact><AbilityIcon info={info} letters /></div>
            </foreignObject>
          </g>
        );
      })}
    </g>
  );
}
