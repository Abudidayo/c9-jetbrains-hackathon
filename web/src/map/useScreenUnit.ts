import { useContext, useEffect, useState, type RefObject } from "react";
import { MAP_SIZE } from "./projection";
import { BoardScaleContext, type ScreenSize } from "./zoom";

/** The size of `element`'s box on screen, in pixels, followed as it changes. Null until it has been measured. */
export function useBoxSize(element: RefObject<Element | null>): ScreenSize | null {
  const [size, setSize] = useState<ScreenSize | null>(null);
  useEffect(() => {
    const target = element.current;
    if (!target || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((now) => now?.width === width && now.height === height ? now : { width, height });
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);
  return size;
}

/**
 * Map units per screen pixel on the board that holds `element`, so a mark can keep a size on screen whatever the
 * board's size and zoom. A board that shows only part of the map (a snapshot, or the live map zoomed in) is measured by
 * the part it shows. It is 1 until the board has been measured.
 */
export function useScreenUnit(element: RefObject<SVGElement | null>) {
  // A layer drawn inside a map is told the scale by the map itself, which follows the zoom.
  const board = useContext(BoardScaleContext);
  const [unit, setUnit] = useState(1);
  const measure = board === null;
  useEffect(() => {
    if (!measure) return;
    const target = element.current;
    const svg = target instanceof SVGSVGElement ? target : target?.ownerSVGElement;
    if (!svg || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const shown = svg.viewBox?.baseVal;
      const across = shown?.width || MAP_SIZE;
      const down = shown?.height || MAP_SIZE;
      // The board fits what it shows inside its box, so the tighter of the two directions sets the scale.
      if (width > 0 && height > 0) setUnit(Math.max(across / width, down / height));
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, [element, measure]);
  return board ? board.unit : unit;
}
