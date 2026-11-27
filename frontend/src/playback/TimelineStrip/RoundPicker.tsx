import { useEffect, useRef, type WheelEvent } from "react";
import type { MatchTimeline } from "@/contract/match-timeline";
import { useAppStore } from "@/store";
import { SIDE_COLORS } from "../layer/sideColors";
import { summariseRound } from "./roundSummary";
import styles from "./TimelineStrip.module.css";

/** Previous / next round and a scrolling row of round chips. Fixed height: 24+ rounds scroll sideways. */
export function RoundPicker({ match }: { match: MatchTimeline }) {
  const roundIndex = useAppStore((s) => s.roundIndex);
  const goToRound = useAppStore((s) => s.goToRound);
  const scroller = useRef<HTMLDivElement>(null);
  const count = match.rounds.length;

  // Keep the current round in view when it changes (round buttons, keys, a jump from another panel).
  useEffect(() => {
    const chip = scroller.current?.querySelector<HTMLElement>("[aria-current='true']");
    chip?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [roundIndex]);

  // A mouse wheel scrolls the row sideways.
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    const node = scroller.current;
    if (!node || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    node.scrollLeft += event.deltaY;
  };

  return (
    <div className={styles.picker}>
      <button
        type="button"
        className={styles.iconButton}
        aria-label="Previous round"
        title="Previous round ["
        aria-keyshortcuts="["
        disabled={roundIndex <= 0}
        onClick={() => goToRound(roundIndex - 1)}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path
            d="M10 3 5 8l5 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <div className={styles.chips} ref={scroller} onWheel={onWheel} role="group" aria-label="Rounds">
        {match.rounds.map((_, index) => {
          const summary = summariseRound(match, index)!;
          const current = index === roundIndex;
          return (
            <button
              key={index}
              type="button"
              className={`${styles.chip} ${current ? styles.chipCurrent : ""}`}
              aria-current={current ? "true" : undefined}
              aria-label={summary.description}
              title={summary.description}
              onClick={() => goToRound(index)}
              data-round-index={index}
            >
              <span className={styles.chipNumber}>{summary.number}</span>
              <span className={styles.chipAttacker} style={{ color: SIDE_COLORS.attacker }}>
                {summary.attackerCode}
              </span>
              <span
                className={styles.chipWinner}
                style={{ background: summary.winnerSide ? SIDE_COLORS[summary.winnerSide] : undefined }}
                data-winner={summary.winnerSide ?? "none"}
              />
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className={styles.iconButton}
        aria-label="Next round"
        title="Next round ]"
        aria-keyshortcuts="]"
        disabled={roundIndex >= count - 1}
        onClick={() => goToRound(roundIndex + 1)}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path
            d="m6 3 5 5-5 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  );
}
