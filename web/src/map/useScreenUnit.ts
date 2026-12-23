import { useEffect, useState, type RefObject } from "react";
import { MAP_SIZE } from "./projection";

/**
 * Map units per screen pixel on the board that holds `element`, so a mark can keep a size on screen whatever the
 * board's size. A board that shows only part of the map (a snapshot) is measured by the part it shows. It is 1 until
 * the board has been measured.
 */
export function useScreenUnit(element: RefObject<SVGElement | null>) {
  const [unit, setUnit] = useState(1);
  useEffect(() => {
    const target = element.current;
    const board = target instanceof SVGSVGElement ? target : target?.ownerSVGElement;
    if (!board || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const shown = board.viewBox?.baseVal;
      const across = shown?.width || MAP_SIZE;
      const down = shown?.height || MAP_SIZE;
      // The board fits what it shows inside its box, so the tighter of the two directions sets the scale.
      if (width > 0 && height > 0) setUnit(Math.max(across / width, down / height));
    });
    observer.observe(board);
    return () => observer.disconnect();
  }, [element]);
  return unit;
}
