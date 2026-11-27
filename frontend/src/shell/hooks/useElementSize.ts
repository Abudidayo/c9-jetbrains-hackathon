import { useCallback, useEffect, useState } from "react";

export interface ElementSize {
  width: number;
  height: number;
}

/**
 * Tracks the content-box size of an element with a ResizeObserver. Attach `ref` to the element; `width` and `height`
 * are whole CSS pixels and stay 0 until the first measurement. The board area uses it to size the Konva stage.
 */
export function useElementSize<T extends HTMLElement>(): ElementSize & { ref: (node: T | null) => void } {
  const [node, setNode] = useState<T | null>(null);
  const [size, setSize] = useState<ElementSize>({ width: 0, height: 0 });
  const ref = useCallback((next: T | null) => setNode(next), []);

  useEffect(() => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const width = Math.floor(entry.contentRect.width);
      const height = Math.floor(entry.contentRect.height);
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);

  return { ref, ...size };
}
