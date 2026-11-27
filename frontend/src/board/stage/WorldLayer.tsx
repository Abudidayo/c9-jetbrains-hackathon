import { useLayoutEffect, useRef } from "react";
import type Konva from "konva";
import { Layer } from "react-konva";
import { useAppStore } from "@/store";
import type { ViewState } from "@/store/viewSlice";
import { LayerBoundary } from "./LayerBoundary";
import { BOARD_LAYER_ATTR, type BoardLayerDefinition } from "./layerTypes";
import { worldAttrs } from "./worldAttrs";

/**
 * One registered layer inside its own Konva layer. The layer carries the view transform, written straight to the Konva
 * node when the store's view changes: panning and zooming redraw canvases but never re-render React.
 */
export function WorldLayer({ definition }: { definition: BoardLayerDefinition }) {
  const ref = useRef<Konva.Layer>(null);

  useLayoutEffect(() => {
    const layer = ref.current;
    if (!layer) return;
    // Name the canvas element after its layer, so tools and browser tests find a layer without counting canvases.
    layer.getNativeCanvasElement().dataset.boardLayer = definition.id;
    const apply = (view: ViewState) => {
      layer.setAttrs(worldAttrs(view));
      layer.batchDraw();
    };
    apply(useAppStore.getState().view);
    return useAppStore.subscribe((state, previous) => {
      if (state.view !== previous.view) apply(state.view);
    });
  }, [definition.id]);

  const { Component } = definition;
  return (
    <Layer ref={ref} listening={definition.listening ?? true} {...{ [BOARD_LAYER_ATTR]: definition.id }}>
      <LayerBoundary layerId={definition.id}>
        <Component />
      </LayerBoundary>
    </Layer>
  );
}
