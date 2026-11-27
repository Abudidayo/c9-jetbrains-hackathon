import { memo, useMemo } from "react";
import type { Context } from "konva/lib/Context";
import type { Shape as KonvaShape } from "konva/lib/Shape";
import { Shape } from "react-konva";
import type { Drawing } from "@/contract/board-doc";
import { useBoardGeometry } from "@/board/stage/boardView";
import { boardItem } from "@/board/stage/boardPointer";
import type { Point } from "@/board/stage/viewMath";
import { useAppStore } from "@/store";
import { drawingPoints } from "./itemGeometry";
import { paintDrawing, paintDrawingHit } from "./paintDrawing";

const DRAWING_ATTR = "drawing";
const POINTS_ATTR = "stagePoints";

const read = (shape: KonvaShape) => ({
  item: shape.getAttr(DRAWING_ATTR) as Drawing,
  points: shape.getAttr(POINTS_ATTR) as Point[],
  // Read at draw time, so zooming redraws strokes at the right size without re-rendering React.
  scale: useAppStore.getState().view.scale,
});

function scene(context: Context, shape: KonvaShape): void {
  const { item, points, scale } = read(shape);
  paintDrawing(context, item, points, scale);
}

function hit(context: Context, shape: KonvaShape): void {
  const { item, points, scale } = read(shape);
  paintDrawingHit(context, item, points, scale, shape.colorKey);
}

/** One drawing on the map. Memoised on the item, so moving or drawing one item does not re-render the others. */
export const DrawingShape = memo(function DrawingShape({ item }: { item: Drawing }) {
  const { gameToStage } = useBoardGeometry();
  const points = useMemo(() => drawingPoints(item).map(gameToStage), [item, gameToStage]);
  return (
    <Shape
      {...boardItem(item.id)}
      sceneFunc={scene}
      hitFunc={hit}
      perfectDrawEnabled={false}
      {...{ [DRAWING_ATTR]: item, [POINTS_ATTR]: points }}
    />
  );
});
