import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { visibleViewport } from "../review/snapshot/snapshotView";
import { tipPlace, type TipSide } from "./bubbleParts";

/** Who a bubble is and where they are, right beside it. Out of the pop-ups and bars, which would cut it off. */
export function LiveTip({ anchor, side, children }: {
  anchor: RefObject<HTMLElement | null>; side: TipSide; children: ReactNode;
}) {
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    let frame = 0;
    // A bubble on the round player moves while its person plays, and its tip goes with it.
    const place = () => {
      if (anchor.current && box.current) {
        const { x, y } = tipPlace(anchor.current.getBoundingClientRect(), box.current.getBoundingClientRect(), side, visibleViewport());
        box.current.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [anchor, side]);
  return createPortal(<span ref={box} className="live-tip" aria-hidden="true">{children}</span>, document.body);
}
