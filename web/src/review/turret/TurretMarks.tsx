import { useContext, useMemo } from "react";
import { abilityInfo, getMapByName, mapImageUrl, type BoardBox, type PlayerIcon } from "../../map";
import { readFloor } from "../../map/floor";
import { AppearanceContext, iconScale } from "../../map/appearance";
import { PORTRAIT_SIZE } from "../../map/layout";
import type { MapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import { useBoardScale } from "../../map/zoom";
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
  region?: BoardBox;
}

// Leave the cone anchored at the cast. Keep the tag inside the saved crop, or the part of the map in sight, even at its
// edges. `size` is the tag's size on the board.
function tagPosition(point: { x: number; y: number }, icons: readonly PlayerIcon[], radius: number, box: BoardBox,
  size = SIZE) {
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  // An off-screen cast must not acquire a label inside the crop.
  if (point.x < box.x || point.x > right || point.y < box.y || point.y > bottom) return point;
  const insetX = Math.min(size, box.width) / 2;
  const insetY = Math.min(size, box.height) / 2;
  const inside = (x: number, y: number) => ({
    x: Math.max(box.x + insetX, Math.min(right - insetX, x)),
    y: Math.max(box.y + insetY, Math.min(bottom - insetY, y)),
  });
  const gap = radius + size / 2 + 4 * size / SIZE;
  const clear = ({ x, y }: typeof point) => icons.every(icon => Math.hypot(x - icon.x, y - icon.y) >= gap);
  const nearest = inside(point.x, point.y);
  if (clear(nearest)) return nearest;
  for (const distance of [gap, 2 * gap, 3 * gap]) {
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      const tag = inside(point.x + Math.cos(angle) * distance, point.y + Math.sin(angle) * distance);
      if (clear(tag)) return tag;
    }
  }
  return nearest;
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
export function TurretMarks({ placements, mapName, now, view, icons = [], region }: TurretMarksProps) {
  // Zoomed in, the mark grows gently on screen and its tag keeps to the part of the map in sight (D-067).
  const { mark, visible } = useBoardScale();
  const radius = PORTRAIT_SIZE * iconScale[useContext(AppearanceContext).icons] * mark / 2;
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
        const tag = tagPosition(point, icons, radius, region ?? visible, SIZE * mark);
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
              transform={`translate(${point.x} ${point.y}) rotate(${angle})${mark === 1 ? "" : ` scale(${mark})`}`} />}
            {(tag.x !== point.x || tag.y !== point.y) && <line className="turret-leader" x1={point.x} y1={point.y} x2={tag.x} y2={tag.y}
              stroke="currentColor" strokeWidth={2 * mark} strokeDasharray={`${4 * mark} ${3 * mark}`} />}
            <foreignObject x={tag.x / mark - SIZE / 2} y={tag.y / mark - SIZE / 2} width={SIZE} height={SIZE}
              transform={mark === 1 ? undefined : `scale(${mark})`} className="cast-pin" data-afar aria-hidden="true">
              <div className="cast-chip" data-compact><AbilityIcon info={info} letters /></div>
            </foreignObject>
          </g>
        );
      })}
    </g>
  );
}
