import { useRef } from "react";
import { useClockFrame } from "../clock/useClock";
import { formatClock } from "./formatClock";
import styles from "./TimelineStrip.module.css";

/**
 * "0:12.5 / 1:28.0". The current time follows the clock directly (a text write per tenth of a second, no React
 * render); the duration is a normal prop.
 */
export function ClockReadout({ endMs }: { endMs: number }) {
  const now = useRef<HTMLSpanElement>(null);
  useClockFrame((tMs) => {
    const node = now.current;
    if (!node) return;
    const text = formatClock(tMs);
    if (node.textContent !== text) node.textContent = text;
  });
  return (
    <span className={styles.clock} data-testid="playback-clock" aria-label="Round time">
      <span ref={now} data-testid="playback-time" />
      <span className={styles.clockSep}> / </span>
      <span data-testid="playback-duration">{formatClock(endMs)}</span>
    </span>
  );
}
