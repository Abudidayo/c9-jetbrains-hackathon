import { useMemo } from "react";
import { useAppStore } from "@/store";
import type { ScrubberMarkerProps, ScrubberMarkerSlot } from "@/playback/TimelineStrip/scrubberSlots";
import { shortDescription } from "./describe";
import { formatMomentTime } from "./pin";
import { resolvePins } from "./visibility";
import styles from "./PinMarkers.module.css";

/**
 * Pin markers under the scrubber: one per moment that has pinned items in the round on screen. A press jumps there
 * (paused) and selects the items pinned to it. Nothing is shown unless the board's match is the one loaded.
 */
function PinMarkers({ match, round }: ScrubberMarkerProps) {
  const items = useAppStore((state) => state.board?.items);
  const ref = useAppStore((state) => state.board?.match_ref ?? null);
  const roundIndex = useAppStore((state) => state.roundIndex);
  const seek = useAppStore((state) => state.seek);
  const setSelectedItems = useAppStore((state) => state.setSelectedItems);
  const resolved = resolvePins(ref, match).status === "resolved";

  const moments = useMemo(() => {
    const byTime = new Map<number, NonNullable<typeof items>[number][]>();
    for (const item of resolved ? (items ?? []) : []) {
      if (item.pin?.round !== round.round.number) continue;
      byTime.set(item.pin.t_ms, [...(byTime.get(item.pin.t_ms) ?? []), item]);
    }
    return [...byTime.entries()].sort((a, b) => a[0] - b[0]);
  }, [items, resolved, round.round.number]);

  const end = round.endMs;
  return (
    <>
      {moments.map(([tMs, group]) => {
        const label =
          group.length === 1
            ? `Pinned ${shortDescription(group[0]!)} at ${formatMomentTime(tMs)}`
            : `${group.length} pinned items at ${formatMomentTime(tMs)}`;
        return (
          <button
            key={tMs}
            type="button"
            tabIndex={-1}
            className={styles.marker}
            style={{ left: `${end > 0 ? Math.min(1, Math.max(0, tMs / end)) * 100 : 0}%` }}
            aria-label={label}
            title={label}
            data-testid="pin-marker"
            data-t-ms={tMs}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => {
              seek(roundIndex, tMs, { play: false });
              setSelectedItems(group.map((item) => item.id));
            }}
          >
            {group.length > 1 ? <span className={styles.count}>{group.length}</span> : null}
          </button>
        );
      })}
    </>
  );
}

const pinMarkers: ScrubberMarkerSlot = { id: "pinned-notes", Component: PinMarkers };
export default pinMarkers;
