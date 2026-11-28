import { useMemo } from "react";
import type { Drawing } from "@/contract/board-doc";
import { LAYER_ORDER, type BoardLayerDefinition } from "@/board/stage/layerTypes";
import { useVisibleBoardItems } from "@/notes/visibility";
import { DrawingShape } from "./DrawingShape";

/** Arrows, lines, freehand strokes, rectangles and circles, in item order (later items on top). */
function DrawingsLayer() {
  const items = useVisibleBoardItems(); // pinned items outside their moment are neither drawn nor hittable
  const drawings = useMemo(() => items.filter((item): item is Drawing => item.kind === "drawing"), [items]);
  return drawings.map((item) => <DrawingShape key={item.id} item={item} />);
}

const drawingsLayer: BoardLayerDefinition = {
  id: "drawings",
  order: LAYER_ORDER.drawings,
  Component: DrawingsLayer,
};
export default drawingsLayer;
