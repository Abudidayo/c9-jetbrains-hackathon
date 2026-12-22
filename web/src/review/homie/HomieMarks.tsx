import { useMemo, useRef } from "react";
import type { MapProjection } from "../../map/projection";
import { useScreenUnit } from "../../map/useScreenUnit";
import { StillDrawings } from "../draw/CoachDrawings";
import { drawingsOf, type Mark } from "./homieDrawings";
import "./homie.css";

export type { Mark };

/** What little homie draws for an answer: the coach's own drawing shapes, in little homie's colour. A plan is dashed. */
export function HomieMarks({ marks, view, mapName }: { marks: Mark[]; view: MapProjection; mapName: string | null }) {
  const anchor = useRef<SVGGElement>(null);
  const unit = useScreenUnit(anchor);
  const drawn = useMemo(() => drawingsOf(marks, view, unit), [marks, view, unit]);
  return (
    <g ref={anchor} className="homie-marks">
      {(["place", "cast", "plan"] as const).map(shows => {
        const drawings = drawn.filter(mark => mark.shows === shows).flatMap(mark => mark.drawings);
        return drawings.length > 0 && (
          <g key={shows} data-homie-marks={shows}>
            <StillDrawings drawings={drawings} view={view} mapName={mapName} tint="var(--color-homie)" />
          </g>
        );
      })}
    </g>
  );
}
