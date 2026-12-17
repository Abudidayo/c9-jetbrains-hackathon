import { isToxicScreen, TOXIC_SCREEN_MAX_REACH } from "../../map/abilities";
import type { components } from "../../api/schema";
import type { MapProjection } from "../../map/projection";

type Cast = Pick<components["schemas"]["Cast"], "ability_id" | "cast_position" | "cast_direction">;

/**
 * The way a Toxic Screen was sent and the most it could reach that way: from where Viper stood, along her recorded
 * aim, out to the screen's full length on this map. The supplement records aim, never where the wall ended, so the
 * line is a possible reach and is not cut at walls, which the screen burns through.
 */
export function CastDirection({ cast, view }: { cast: Cast; view: MapProjection }) {
  const { cast_position: point, cast_direction: aim } = cast;
  if (!isToxicScreen(cast.ability_id) || !point || !aim || (!aim.x && !aim.y)) return null;
  const scale = TOXIC_SCREEN_MAX_REACH / Math.hypot(aim.x, aim.y);
  const origin = view.project(point);
  // Project both ends so that swapping game axes and turning the board also turn the line.
  const end = view.project({ x: point.x + aim.x * scale, y: point.y + aim.y * scale });
  const reach = Math.hypot(end.x - origin.x, end.y - origin.y);
  const angle = Math.atan2(end.y - origin.y, end.x - origin.x) * 180 / Math.PI;
  const chevrons = [1 / 3, 2 / 3, 1].map(part => `M${reach * part - 9} -7l8 7-8 7`).join("");
  return (
    <g className="cast-direction" role="img" aria-label="Toxic Screen cast direction and longest possible reach, estimated"
      pointerEvents="none" transform={`translate(${origin.x} ${origin.y}) rotate(${angle})`}>
      <path d={`M0 0H${reach}`} stroke="#123a22" strokeWidth="12" opacity=".75" />
      <path d={`M0 0H${reach}`} stroke="#64f974" strokeWidth="5" />
      <path d={chevrons} stroke="#d4ffae" strokeWidth="4" fill="none" />
    </g>
  );
}
