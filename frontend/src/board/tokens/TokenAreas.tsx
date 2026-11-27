import { memo } from "react";
import { Circle, Group, Line } from "react-konva";
import type { Token } from "@/contract/board-doc";
import { HALO_COLOR, SIDE_STYLES } from "./sideStyle";
import { areaGeometry, type GamePlane } from "./tokenGeometry";

/** Fill and edge alpha of an ability's area. */
const FILL_ALPHA = "2e"; // ~18 %
const EDGE_ALPHA = "d9"; // ~85 %

/**
 * The ground an ability covers. Drawn in stage-local pixels, so it grows and shrinks with the map (unlike the icon),
 * and turns with the view because the layer does. Lines and edges keep one width on screen at every zoom.
 */
export const TokenArea = memo(function TokenArea({
  token,
  plane,
  stagePerGameUnit,
}: {
  token: Token;
  plane: GamePlane;
  stagePerGameUnit: number;
}) {
  const area = areaGeometry(token, plane, stagePerGameUnit);
  if (!area) return null;
  const color = SIDE_STYLES[token.side].color;
  const dash = SIDE_STYLES[token.side].dash.length > 0 ? [6, 4] : [];
  switch (area.kind) {
    case "circle":
      return (
        <Circle
          x={area.centre.x}
          y={area.centre.y}
          radius={area.radius}
          fill={`${color}${FILL_ALPHA}`}
          stroke={`${color}${EDGE_ALPHA}`}
          strokeWidth={1.75}
          strokeScaleEnabled={false}
          dash={dash}
          listening={false}
        />
      );
    case "line":
      return (
        <Group listening={false}>
          <Line
            points={[area.from.x, area.from.y, area.to.x, area.to.y]}
            stroke={HALO_COLOR}
            strokeWidth={8}
            strokeScaleEnabled={false}
            lineCap="round"
          />
          <Line
            points={[area.from.x, area.from.y, area.to.x, area.to.y]}
            stroke={color}
            strokeWidth={4}
            strokeScaleEnabled={false}
            lineCap="round"
            dash={dash.length > 0 ? [10, 5] : []}
          />
        </Group>
      );
    case "cone":
      return (
        <Line
          points={area.polygon.flatMap((p) => [p.x, p.y])}
          closed
          fill={`${color}${FILL_ALPHA}`}
          stroke={`${color}${EDGE_ALPHA}`}
          strokeWidth={1.75}
          strokeScaleEnabled={false}
          lineJoin="round"
          dash={dash}
          listening={false}
        />
      );
  }
});
