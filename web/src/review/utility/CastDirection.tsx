import { isToxicScreen } from "../../map/abilities";
import type { components } from "../../api/schema";
import type { MapProjection } from "../../map/projection";

type Cast = Pick<components["schemas"]["Cast"], "ability_id" | "cast_position" | "cast_direction">;

/** A direction cue of fixed visual length. The supplement records aim, never the wall's end. */
export function CastDirection({ cast, view }: { cast: Cast; view: MapProjection }) {
  const { cast_position: point, cast_direction: aim } = cast;
  if (!isToxicScreen(cast.ability_id) || !point || !aim || (!aim.x && !aim.y)) return null;
  const origin = view.project(point);
  // Project both ends so that swapping game axes and turning the board also turn the line.
  const ahead = view.project({ x: point.x + aim.x, y: point.y + aim.y });
  const angle = Math.atan2(ahead.y - origin.y, ahead.x - origin.x) * 180 / Math.PI;
  return (
    <g className="cast-direction" role="img" aria-label="Toxic Screen cast direction, estimated"
      pointerEvents="none" transform={`translate(${origin.x} ${origin.y}) rotate(${angle})`}>
      <path d="M0 0H264" stroke="#123a22" strokeWidth="12" opacity=".75" />
      <path d="M0 0H264" stroke="#64f974" strokeWidth="5" />
      <path d="M75 -7l8 7-8 7M165 -7l8 7-8 7M255 -7l8 7-8 7"
        stroke="#d4ffae" strokeWidth="4" fill="none" />
    </g>
  );
}
