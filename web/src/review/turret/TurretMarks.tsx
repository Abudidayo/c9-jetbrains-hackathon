import { useContext, useMemo } from "react";
import { abilityInfo, getMapByName, mapImageUrl, type PlayerIcon } from "../../map";
import { readFloor } from "../../map/floor";
import { AppearanceContext, iconScale } from "../../map/appearance";
import { PORTRAIT_SIZE } from "../../map/layout";
import { MAP_SIZE, type MapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import { AbilityIcon } from "../utility/AbilityIcon";
import { facingWords, TURRET_NOTE, turretFacing, type TurretPlacement, turretsAt } from "./turrets";
import "./turret.css";

// The mark is the size of a kept cast tag. The facing is a short cone: a way, never a reach.
const SIZE = 36;
const CONE_LENGTH = 92;
const CONE_HALF_ANGLE = 26 * Math.PI / 180;

interface TurretMarksProps {
  placements: readonly TurretPlacement[];
  mapName: string | null;
  now: number;
  view: MapProjection;
  icons?: readonly PlayerIcon[];
}

// Leave the cone at the cast. Move only the tag if a portrait would cover it.
function tagPosition(point: { x: number; y: number }, icons: readonly PlayerIcon[], radius: number) {
  const gap = radius + SIZE / 2 + 4;
  const clear = (x: number, y: number) => icons.every(icon => Math.hypot(x - icon.x, y - icon.y) >= gap);
  if (clear(point.x, point.y)) return point;
  for (const distance of [gap, 2 * gap, 3 * gap]) {
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      const x = point.x + Math.cos(angle) * distance;
      const y = point.y + Math.sin(angle) * distance;
      if (Math.min(x, y, MAP_SIZE - x, MAP_SIZE - y) >= SIZE / 2 && clear(x, y)) return { x, y };
    }
  }
  return point;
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
export function TurretMarks({ placements, mapName, now, view, icons = [] }: TurretMarksProps) {
  const radius = PORTRAIT_SIZE * iconScale[useContext(AppearanceContext).icons] / 2;
  const map = getMapByName(mapName);
  const art = useMapImage(mapImageUrl(mapName));
  const floor = useMemo(() => art.image ? readFloor(art.image) : null, [art.image]);
  const marks = useMemo(() => placements.map(placement => ({
    ...placement, facing: turretFacing(placement.cast, map, floor),
    // A Turret cast identifies the icon even when the round has no player samples.
    info: abilityInfo(placement.agent?.trim() || "Killjoy", placement.cast.ability_id),
  })), [placements, map, floor]);

  return (
    <g className="turret-marks">
      {turretsAt(marks, now).map(({ cast, name, team, facing, info }) => {
        if (!cast.cast_position) return null;
        const point = view.project(cast.cast_position);
        const tag = tagPosition(point, icons, radius);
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
            {tag !== point && <line className="turret-leader" x1={point.x} y1={point.y} x2={tag.x} y2={tag.y}
              stroke="currentColor" strokeWidth={2} strokeDasharray="4 3" />}
            <foreignObject x={tag.x - SIZE / 2} y={tag.y - SIZE / 2} width={SIZE} height={SIZE}
              className="cast-pin" data-afar aria-hidden="true">
              <div className="cast-chip" data-compact><AbilityIcon info={info} letters /></div>
            </foreignObject>
          </g>
        );
      })}
    </g>
  );
}
