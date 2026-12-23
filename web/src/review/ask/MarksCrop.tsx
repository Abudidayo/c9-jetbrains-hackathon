import { memo, useContext } from "react";
import { getMapByName, MapView, type BoardBox } from "../../map";
import { AppearanceContext } from "../../map/appearance";
import { emptyFrame } from "../../map/frame";
import { MAP_SIZE, mapProjection, type MapProjection } from "../../map/projection";
import { HomieMarks, type Mark } from "../homie/HomieMarks";

// The least of the map a crop shows, in board units, so the places around the marks can be told.
const SMALLEST = 260;
const ROOM = 40;

/** A square of the map with every mark in it, kept on the map. */
function around(marks: Mark[], { project }: MapProjection): BoardBox {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const { kind, points } of marks) {
    const [from, to] = points.map(project);
    const reach = kind === "Circle" && to ? Math.hypot(to.x - from.x, to.y - from.y) : 0;
    for (const { x, y } of kind === "Arrow" && to ? [from, to] : [from]) {
      xs.push(x - reach, x + reach);
      ys.push(y - reach, y + reach);
    }
  }
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.min(MAP_SIZE, Math.max(SMALLEST, right - left + 2 * ROOM, bottom - top + 2 * ROOM));
  const start = (middle: number) => Math.max(0, Math.min(middle - size / 2, MAP_SIZE - size));
  return { x: start((left + right) / 2), y: start((top + bottom) / 2), width: size, height: size };
}

/**
 * The part of the map around a fact's marks, with them drawn on it. A label would cover the marks at this size, so it
 * is left to the fact's line, which says the same. It is drawn once and not with each frame of the Replay.
 */
export const MarksCrop = memo(function MarksCrop({ marks, mapName }: { marks: Mark[]; mapName: string | null }) {
  const { viewFrom } = useContext(AppearanceContext);
  const map = getMapByName(mapName);
  if (!map) return null;
  return (
    <div className="ask-crop" aria-hidden="true" inert>
      <MapView mapName={mapName} region={around(marks, mapProjection(map, viewFrom))} frame={emptyFrame} hasSamples={false}
        coachTeamId="" showPlayers={false}>
        {view => <HomieMarks marks={marks.filter(({ kind }) => kind !== "Text")} view={view} mapName={mapName} />}
      </MapView>
    </div>
  );
});
