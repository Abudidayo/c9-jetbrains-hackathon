import { useEffect, useState } from "react";
import { nearestCallout, calloutDisplayName, type MapInfo } from "@/maps";
import { useAppStore } from "@/store";
import { pointerTracker, type TrackedPointer } from "./pointerTracker";
import styles from "./BoardStage.module.css";

/**
 * Cursor position in game coordinates and the nearest callout, for everyone placing things on the map. On in dev
 * builds; the backtick key toggles it in any build. It re-renders at most once per frame.
 */
export function DebugReadout({ map }: { map: MapInfo }) {
  const visible = useAppStore((state) => state.showDebug);
  const [pointer, setPointer] = useState<TrackedPointer | null>(pointerTracker.get());

  useEffect(() => {
    if (!visible) return;
    let frame = 0;
    let pending: TrackedPointer | null = null;
    const unsubscribe = pointerTracker.subscribe((next) => {
      pending = next;
      if (frame === 0) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          setPointer(pending);
        });
      }
    });
    return () => {
      unsubscribe();
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [visible]);

  if (!visible) return null;
  const near = pointer ? nearestCallout(map, pointer.game) : undefined;
  return (
    <div className={styles.debug} data-testid="debug-readout" role="status" aria-label="Pointer position">
      {pointer ? (
        <>
          <span>
            x {Math.round(pointer.game.x)} y {Math.round(pointer.game.y)}
          </span>
          {near ? (
            <span className={styles.debugNear}>
              near {calloutDisplayName(near.callout)} ({Math.round(near.distance)})
            </span>
          ) : null}
        </>
      ) : (
        <span>pointer off the map</span>
      )}
    </div>
  );
}
