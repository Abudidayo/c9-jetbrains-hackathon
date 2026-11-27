import { useEffect, type RefObject } from "react";
import type Konva from "konva";

/**
 * Konva sizes its canvases for the device pixel ratio the page had when they were created. Dragging the window to a
 * screen with another ratio (or zooming the browser) would leave the map blurry, so this follows the ratio and
 * resizes the canvases when it changes.
 */
export function useDevicePixelRatio(stageRef: RefObject<Konva.Stage | null>): void {
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    let query: MediaQueryList | undefined;
    let dispose: () => void = () => undefined;

    const watch = () => {
      const ratio = window.devicePixelRatio;
      query = window.matchMedia(`(resolution: ${ratio}dppx)`);
      const onChange = () => {
        const stage = stageRef.current;
        const next = window.devicePixelRatio;
        if (stage) {
          stage.getLayers().forEach((layer) => {
            layer.getCanvas().setPixelRatio(next);
            layer.batchDraw();
          });
        }
        dispose();
        watch();
      };
      query.addEventListener("change", onChange, { once: true });
      dispose = () => query?.removeEventListener("change", onChange);
    };

    watch();
    return () => dispose();
  }, [stageRef]);
}
