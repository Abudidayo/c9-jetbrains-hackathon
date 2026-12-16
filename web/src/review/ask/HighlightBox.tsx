import type { MapProjection } from "../../map/projection";
import { boxOf, type MapRegion } from "../snapshot/snapshotView";

/**
 * The area of the map the coach highlighted, as on the board: a dashed box in the accent colour, drawn on the map in
 * the map's own units, so it stays on the same place however the map is turned. It takes no clicks.
 */
export function HighlightBox({ region, view }: { region: MapRegion; view: MapProjection }) {
  const box = boxOf(region, view);
  return (
    <rect className="ask-highlight-box" x={box.x} y={box.y} width={box.width} height={box.height} aria-hidden="true" />
  );
}
