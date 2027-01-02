import { useContext, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { MAP_SIZE } from "./projection";
import "./zoom.css";
import { useBoxSize } from "./useScreenUnit";
import {
  isZoomed, keepInRange, markScale, MapZoomContext, onMapPart, shownBox, turnView, useZoomView, viewBoxOf,
  type BoardScale,
} from "./zoom";

type Box = { x: number; y: number; width: number; height: number };

/**
 * What a map board shows and at what scale (D-067). The live map follows the review's zoom; a board given a `region`
 * (a snapshot's box) shows that region and never zooms. When the board turns ("View from"), the zoom stays on the same
 * spot of the map.
 */
export function useBoardZoom(board: RefObject<SVGSVGElement | null>, region: Box | undefined, rotation: number | undefined) {
  const store = useContext(MapZoomContext);
  const live = region ? null : store;
  const stored = useZoomView(live);
  const box = useBoxSize(board);
  const view = box ? keepInRange(stored, box) : stored;

  const turnedFrom = useRef(rotation);
  useLayoutEffect(() => {
    const from = turnedFrom.current;
    turnedFrom.current = rotation;
    if (!live || from === undefined || rotation === undefined || from === rotation) return;
    live.set(turnView(live.get(), rotation - from));
  }, [live, rotation]);

  const shown = region ?? viewBoxOf(view);
  const zoom = region ? 1 : view.zoom;
  const visible = region ?? (box ? onMapPart(shownBox(view, box)) : { x: 0, y: 0, width: MAP_SIZE, height: MAP_SIZE });
  const unit = box?.width && box.height ? Math.max(shown.width / box.width, shown.height / box.height) : 1;
  const scale: BoardScale = useMemo(() => ({
    unit, zoom, mark: markScale(zoom),
    visible: { x: visible.x, y: visible.y, width: visible.width, height: visible.height },
  }), [unit, zoom, visible.x, visible.y, visible.width, visible.height]);
  return { viewBox: shown, zoomed: !region && isZoomed(view), scale };
}
