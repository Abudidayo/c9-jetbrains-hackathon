import { useLayoutEffect, useRef, type FocusEvent } from "react";
import { isZoomed, MAX_ZOOM, useZoomView } from "../../map/zoom";
import type { MapZoom } from "./useMapZoom";
import "./zoom.css";

const glyphs = {
  in: <path d="M10 4.5v11M4.5 10h11" />,
  out: <path d="M4.5 10h11" />,
  // Four corners of a frame: the whole map in view.
  whole: <path d="M4 8V4h4M12 4h4v4M16 12v4h-4M8 16H4v-4" />,
};

function Glyph({ name }: { name: keyof typeof glyphs }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
      strokeLinejoin="round">{glyphs[name]}</svg>
  );
}

/**
 * The map's zoom buttons, in the map's top right corner, which nothing else takes (D-067): zoom in, zoom out, and back
 * to the whole map while zoomed. They stay where they are, at their size, however far the map is zoomed.
 */
export function ZoomControls({ zoom }: { zoom: MapZoom }) {
  const view = useZoomView(zoom.store);
  const zoomed = isZoomed(view);
  const most = view.zoom >= MAX_ZOOM - 1e-3;
  const group = useRef<HTMLDivElement>(null);
  // The button the keyboard is on. When its own press takes it away or turns it off, the one that still works takes
  // the keyboard's place. A button clicked with the mouse is left alone, so Space still plays after Whole map.
  const held = useRef<HTMLButtonElement | null>(null);
  const hold = ({ target }: FocusEvent<HTMLElement>) => {
    held.current = target instanceof HTMLButtonElement && target.matches(":focus-visible") ? target : null;
  };
  const gone = (button: HTMLButtonElement) => !button.isConnected || button.disabled;
  useLayoutEffect(() => {
    if (!held.current || !gone(held.current)) return;
    group.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
  }, [zoomed, most]);
  return (
    <div ref={group} className="map-zoom" role="group" aria-label="Zoom" onFocus={hold}
      onBlur={() => { if (held.current && !gone(held.current)) held.current = null; }}>
      <button type="button" className="map-zoom-button" aria-label="Zoom in" aria-keyshortcuts="+" title="Zoom in (+)"
        disabled={most} onClick={zoom.zoomIn}><Glyph name="in" /></button>
      <button type="button" className="map-zoom-button" aria-label="Zoom out" aria-keyshortcuts="-" title="Zoom out (-)"
        disabled={!zoomed} onClick={zoom.zoomOut}><Glyph name="out" /></button>
      {zoomed && (
        <button type="button" className="map-zoom-button" aria-label="Whole map" aria-keyshortcuts="0" title="Whole map (0)"
          onClick={zoom.wholeMap}><Glyph name="whole" /></button>
      )}
    </div>
  );
}
