import { useMemo } from "react";
import type { Context } from "konva/lib/Context";
import type { Shape as KonvaShape } from "konva/lib/Shape";
import { Shape } from "react-konva";
import type { Drawing, Note } from "@/contract/board-doc";
import { useBoardGeometry } from "@/board/stage/boardView";
import type { Point } from "@/board/stage/viewMath";
import { LAYER_ORDER, type BoardLayerDefinition } from "@/board/stage/layerTypes";
import { ScreenAnchor } from "@/board/stage/ScreenAnchor";
import { useAppStore } from "@/store";
import { useDrawingStore } from "./drawingStore";
import { drawingBounds, drawingPoints, rectBetween, unionWithPoints, type Rect } from "./itemGeometry";
import { measureNote } from "./noteMetrics";
import { arrowHead } from "./paintDrawing";
import { paintDrawingOutline, paintMarquee, paintNoteOutline } from "./paintOverlay";
import { strokeScreenPx } from "./strokeSizing";

const scaleNow = () => useAppStore.getState().view.scale;

function drawingOutlineScene(context: Context, shape: KonvaShape): void {
  const item = shape.getAttr("drawing") as Drawing;
  const points = shape.getAttr("stagePoints") as Point[];
  const scale = scaleNow();
  const strokePx = strokeScreenPx(item.width, scale);
  let bounds = shape.getAttr("bounds") as Rect;
  if (item.shape === "arrow") {
    // The head can reach past the box around the shaft (a horizontal arrow has no height): include its corners.
    const head = arrowHead(points[0]!, points[points.length - 1]!, strokePx, scale);
    if (head) bounds = unionWithPoints(bounds, [head.left, head.right]);
  }
  paintDrawingOutline(context, bounds, strokePx, scale);
}

function noteOutlineScene(context: Context, shape: KonvaShape): void {
  const { width, height } = measureNote((shape.getAttr("note") as Note).text);
  paintNoteOutline(context, width, height);
}

function marqueeScene(context: Context, shape: KonvaShape): void {
  paintMarquee(context, shape.getAttr("bounds") as Rect, scaleNow());
}

/**
 * Selection feedback for drawings and notes (tokens draw their own ring): an outline per selected item, and the
 * marquee while one is dragged. Nothing here takes pointer input.
 */
function SelectionOverlay() {
  const { gameToStage } = useBoardGeometry();
  const items = useAppStore((state) => state.board?.items);
  const selectedIds = useAppStore((state) => state.selectedItemIds);
  const marquee = useDrawingStore((state) => state.marquee);
  const selected = useMemo(() => {
    const ids = new Set(selectedIds);
    return (items ?? []).filter((item): item is Drawing | Note => ids.has(item.id) && item.kind !== "token");
  }, [items, selectedIds]);

  return (
    <>
      {selected.map((item) =>
        item.kind === "drawing" ? (
          <Shape
            key={item.id}
            listening={false}
            sceneFunc={drawingOutlineScene}
            perfectDrawEnabled={false}
            drawing={item}
            bounds={drawingBounds(item, gameToStage)}
            stagePoints={drawingPoints(item).map(gameToStage)}
          />
        ) : (
          <ScreenAnchor key={item.id} x={gameToStage(item).x} y={gameToStage(item).y} listening={false}>
            <Shape listening={false} sceneFunc={noteOutlineScene} perfectDrawEnabled={false} note={item} />
          </ScreenAnchor>
        ),
      )}
      {marquee ? (
        <Shape
          listening={false}
          sceneFunc={marqueeScene}
          perfectDrawEnabled={false}
          bounds={rectBetween(gameToStage(marquee.a), gameToStage(marquee.b))}
        />
      ) : null}
    </>
  );
}

const selectionLayer: BoardLayerDefinition = {
  id: "drawing-selection",
  order: LAYER_ORDER.overlays,
  Component: SelectionOverlay,
  listening: false,
};
export default selectionLayer;
