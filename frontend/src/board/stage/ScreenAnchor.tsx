import { useLayoutEffect, useRef, type ReactNode } from "react";
import type Konva from "konva";
import { Group } from "react-konva";
import { useAppStore } from "@/store";
import type { ViewState } from "@/store/viewSlice";

export interface ScreenAnchorProps {
  /** Stage-local position of the anchor (use `gameToStage(point)`). */
  x: number;
  y: number;
  /**
   * Size of one child unit in screen pixels, as a function of the zoom (screen px per stage-local px). Default: always
   * 1, so a radius of 8 is 8 screen pixels at every zoom. Return a slowly changing value to let things grow a little
   * when zoomed in, e.g. `(scale) => Math.min(1.4, Math.max(0.9, scale))`.
   */
  size?: (scale: number) => number;
  /** Counter-rotate the map's rotation so children stay upright (default true). */
  upright?: boolean;
  children?: ReactNode;
  /** Any other Konva Group attribute (`name`, `listening`, `visible`, `boardItemId` via `boardItem(id)`, ...). */
  [attr: string]: unknown;
}

/**
 * A Konva group that sits at a stage-local point and lays its children out in SCREEN pixels, upright: the place for
 * token icons, labels, handles and anything else that must keep its size and stay readable when the map is zoomed or
 * rotated. It follows the view imperatively (no React render per wheel event).
 */
export function ScreenAnchor({ x, y, size, upright = true, children, ...rest }: ScreenAnchorProps) {
  const ref = useRef<Konva.Group>(null);
  const sizeRef = useRef(size);
  const uprightRef = useRef(upright);
  useLayoutEffect(() => {
    sizeRef.current = size;
    uprightRef.current = upright;
  });

  useLayoutEffect(() => {
    const group = ref.current;
    if (!group) return;
    const apply = (view: ViewState) => {
      const unit = sizeRef.current ? sizeRef.current(view.scale) : 1;
      const factor = unit / view.scale;
      group.scale({ x: factor, y: factor });
      group.rotation(uprightRef.current ? -view.rotation : 0);
      group.getLayer()?.batchDraw();
    };
    apply(useAppStore.getState().view);
    return useAppStore.subscribe((state, previous) => {
      if (state.view !== previous.view) apply(state.view);
    });
  }, []);

  return (
    <Group ref={ref} x={x} y={y} {...rest}>
      {children}
    </Group>
  );
}
