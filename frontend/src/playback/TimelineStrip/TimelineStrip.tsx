import { useAppStore } from "@/store";
import { formatClock } from "./formatClock";
import styles from "./TimelineStrip.module.css";

/**
 * PLACEHOLDER. C9-18 (playback) replaces the controls and the track area; the strip keeps its fixed height so the
 * board area never resizes while a match plays.
 */
export function TimelineStrip() {
  const round = useAppStore((s) => s.round);
  const tMs = useAppStore((s) => s.tMs);
  const speed = useAppStore((s) => s.speed);
  const roundCount = useAppStore((s) => s.match?.rounds.length ?? 0);

  return (
    <section className={styles.strip} aria-label="Timeline">
      <div className={styles.controls}>
        <button
          type="button"
          className={styles.play}
          disabled
          aria-label="Play"
          title="Playback arrives with C9-18"
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M4.5 3v10l8-5z" fill="currentColor" />
          </svg>
        </button>
        <span className={styles.readout} data-testid="playback-round">
          {roundCount > 0 ? `Round ${round} of ${roundCount}` : "No match"}
        </span>
        <span className={styles.clock}>{formatClock(tMs)}</span>
        <span className={styles.speed}>{speed}x</span>
      </div>
      <div className={styles.track}>
        <div className={styles.line} aria-hidden="true" />
        <p className={styles.trackText}>Round events and the playback cursor appear here.</p>
        <span className={styles.tag}>C9-18 playback</span>
      </div>
    </section>
  );
}
