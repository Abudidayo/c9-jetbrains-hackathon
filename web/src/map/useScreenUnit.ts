import { useEffect, useState, type RefObject } from "react";
import { MAP_SIZE } from "./projection";

/**
 * Map units per screen pixel on the board that holds `element`, so a mark can keep a size on screen whatever the
 * board's size. It is 1 until the board has been measured.
 */
export function useScreenUnit(element: RefObject<SVGElement | null>) {
  const [unit, setUnit] = useState(1);
  useEffect(() => {
    const target = element.current;
    const board = target instanceof SVGSVGElement ? target : target?.ownerSVGElement;
    if (!board || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const side = Math.min(width, height);
      if (side > 0) setUnit(MAP_SIZE / side);
    });
    observer.observe(board);
    return () => observer.disconnect();
  }, [element]);
  return unit;
}
