import { isToxicScreen, TOXIC_SCREEN_MAX_REACH } from "../../map/abilities";
import type { components } from "../../api/schema";
import { toxicColours } from "../../map/mapTheme";
import { MAP_SIZE, type MapProjection } from "../../map/projection";
import { useBoardScale, type BoardScale } from "../../map/zoom";

type Cast = Pick<components["schemas"]["Cast"], "ability_id" | "cast_position" | "cast_direction">;

// Stop at the edge of the board, leaving room for the chevron and stroke. Walls never shorten this line.
function edgeFraction(from: number, delta: number) {
  if (!delta) return Infinity;
  const edge = delta > 0 ? MAP_SIZE - 10 : 10;
  return (edge - from) / delta;
}

/** Whether the line from `from` along `delta` passes through the part of the map in sight (Liang-Barsky). */
function crosses({ visible }: BoardScale, from: { x: number; y: number }, delta: { x: number; y: number }) {
  let low = 0;
  let high = 1;
  const sides = [
    [-delta.x, from.x - visible.x], [delta.x, visible.x + visible.width - from.x],
    [-delta.y, from.y - visible.y], [delta.y, visible.y + visible.height - from.y],
  ];
  for (const [step, room] of sides) {
    if (!step) {
      if (room < 0) return false;
      continue;
    }
    const at = room / step;
    if (step < 0) low = Math.max(low, at);
    else high = Math.min(high, at);
    if (low > high) return false;
  }
  return true;
}

/**
 * The way a Toxic Screen was sent and the most it could reach that way: from where Viper stood, along her recorded
 * aim, out to the screen's full length on this map. The supplement records aim, never where the wall ended, so the
 * line is a possible reach and is not cut at walls, which the screen burns through.
 */
export function CastDirection({ cast, view }: { cast: Cast; view: MapProjection }) {
  // The reach belongs to the map and zooms with it; the line's width and its chevrons grow gently (D-067).
  const scaled = useBoardScale();
  const { mark } = scaled;
  const { cast_position: point, cast_direction: aim } = cast;
  if (!isToxicScreen(cast.ability_id) || !point || !aim || (!aim.x && !aim.y)) return null;
  const scale = TOXIC_SCREEN_MAX_REACH / Math.hypot(aim.x, aim.y);
  const origin = view.project(point);
  // Project both ends so that swapping game axes and turning the board also turn the line.
  const end = view.project({ x: point.x + aim.x * scale, y: point.y + aim.y * scale });
  const dx = end.x - origin.x;
  const dy = end.y - origin.y;
  const portion = Math.min(1, edgeFraction(origin.x, dx), edgeFraction(origin.y, dy));
  const reach = Math.hypot(dx, dy) * portion;
  // Outside a snapshot's box, or off the part of a zoomed map shown, it is left out, as the names of uses are.
  if (reach <= 0 || !crosses(scaled, origin, { x: dx * portion, y: dy * portion })) return null;
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  const chevrons = [1 / 3, 2 / 3, 1].filter(part => reach * part >= 9 * mark)
    .map(part => `M${reach * part - 9 * mark} ${-7 * mark}l${8 * mark} ${7 * mark}${-8 * mark} ${7 * mark}`).join("");
  const label = "Toxic Screen cast direction and longest possible reach, estimated"
    + (portion < 1 ? ", shown up to the map edge" : "");
  return (
    <g className="cast-direction" role="img" aria-label={label}
      pointerEvents="none" transform={`translate(${origin.x} ${origin.y}) rotate(${angle})`}>
      <path d={`M0 0H${reach}`} stroke={toxicColours.edge} strokeWidth={12 * mark} opacity=".75" />
      <path d={`M0 0H${reach}`} stroke={toxicColours.line} strokeWidth={5 * mark} />
      <path d={chevrons} stroke={toxicColours.chevron} strokeWidth={4 * mark} fill="none" />
    </g>
  );
}
