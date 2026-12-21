import type { components } from "../../api/schema";
import type { MapProjection } from "../../map/projection";
import { StillDrawings } from "../draw/CoachDrawings";
import type { Drawing } from "../draw/drawings";
import "./homie.css";

export type Mark = components["schemas"]["Mark"];

function drawingOf({ kind, points: [first, ...rest], label }: Mark, index: number): Drawing {
  const own = { id: `homie-${index}`, colour: "White", size: "Medium", points: [first, ...rest] } as const;
  return kind === "Text" ? { ...own, points: [first], kind, label: label ?? "" } : { ...own, points: [first, ...rest], kind };
}

/** What little homie draws for an answer: the coach's own drawing shapes, in little homie's colour. A plan is dashed. */
export function HomieMarks({ marks, view, mapName }: { marks: Mark[]; view: MapProjection; mapName: string | null }) {
  return (
    <>
      {(["place", "cast", "plan"] as const).map(shows => {
        const drawings = marks.filter(mark => mark.shows === shows).map(drawingOf);
        return drawings.length > 0 && (
          <g key={shows} data-homie-marks={shows}>
            <StillDrawings drawings={drawings} view={view} mapName={mapName} tint="var(--color-homie)" />
          </g>
        );
      })}
    </>
  );
}
