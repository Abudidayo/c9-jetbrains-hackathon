import type { ViewState } from "@/store/viewSlice";
import { MAP_SIZE } from "./viewMath";

/** The Konva attributes that put a layer's stage-local frame where the view says it is. */
export function worldAttrs(view: ViewState) {
  return {
    x: view.offset.x,
    y: view.offset.y,
    scaleX: view.scale,
    scaleY: view.scale,
    rotation: view.rotation,
    offsetX: MAP_SIZE / 2,
    offsetY: MAP_SIZE / 2,
  };
}
