import { memo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { MatchTimeline } from "@/contract/match-timeline";
import { useAppStore } from "@/store";
import { useClockFrame } from "../clock/useClock";
import { describeEvent, eventKindLabel } from "../engine/events";
import type { RoundIndex } from "../engine/roundIndex";
import type { RoundEvent } from "../engine/types";
import { formatClock } from "./formatClock";
import { scrubberMarkerSlots } from "./scrubberSlots";
import styles from "./TimelineStrip.module.css";

interface Hover {
  /** 0..1 along the track. */
  u: number;
  tMs: number;
  event: RoundEvent | null;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

interface TicksProps {
  match: MatchTimeline;
  round: RoundIndex;
  onHover: (hover: Hover | null) => void;
  onJump: (event: RoundEvent) => void;
}

/** The event ticks. Memoised: they do not change while the time does. */
const Ticks = memo(function Ticks({ match, round, onHover, onJump }: TicksProps) {
  const end = round.endMs;
  return (
    <>
      {round.events.map((event) => {
        const u = end > 0 ? clamp01(event.tMs / end) : 0;
        const unavailable = event.type === "ability_cast" && event.position === null;
        const description = describeEvent(match, event);
        const label = `${formatClock(event.tMs)} ${description}`;
        return (
          <button
            key={event.index}
            type="button"
            tabIndex={-1}
            className={`${styles.tick} ${styles[`tick_${event.type}`]} ${unavailable ? styles.tickUnavailable : ""}`}
            style={{ left: `${u * 100}%` }}
            aria-label={label}
            data-event-type={event.type}
            data-event-index={event.index}
            data-t-ms={event.tMs}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerEnter={() => onHover({ u, tMs: event.tMs, event })}
            onPointerLeave={() => onHover(null)}
            onFocus={() => onHover({ u, tMs: event.tMs, event })}
            onBlur={() => onHover(null)}
            onClick={() => onJump(event)}
          />
        );
      })}
    </>
  );
});

/**
 * The scrubber: a track with the round's events as ticks and a moving thumb. Click and drag anywhere on it to seek
 * (the pointer is captured, so a drag keeps working outside the strip); a tick jumps to its event; hovering shows the
 * time (and what the tick is). The thumb follows the clock directly, so it moves smoothly while playing.
 */
export function Scrubber({ match, round }: { match: MatchTimeline; round: RoundIndex }) {
  const roundIndex = useAppStore((s) => s.roundIndex);
  const tMs = useAppStore((s) => s.tMs);
  const seek = useAppStore((s) => s.seek);
  const end = round.endMs;
  const root = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; wasPlaying: boolean } | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);

  useClockFrame((time) => {
    root.current?.style.setProperty("--progress", String(end > 0 ? clamp01(time / end) : 0));
  });

  const timeAt = (clientX: number): { u: number; tMs: number } | null => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    const u = clamp01((clientX - rect.left) / rect.width);
    return { u, tMs: u * end };
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || end <= 0) return;
    const at = timeAt(event.clientX);
    if (!at) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const state = useAppStore.getState();
    // Scrubbing pauses while the pointer is down, then goes on if it was playing.
    drag.current = { pointerId: event.pointerId, wasPlaying: state.playing };
    seek(roundIndex, at.tMs, { play: false });
    event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const at = timeAt(event.clientX);
    if (!at) return;
    if (drag.current?.pointerId === event.pointerId) seek(roundIndex, at.tMs, { play: false });
    setHover((current) => (current?.event ? current : { u: at.u, tMs: at.tMs, event: null }));
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (current.wasPlaying) useAppStore.getState().play();
  };

  // Arrow keys are handled by the strip's keyboard hook (same step as everywhere); these are the slider extras.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Home") seek(roundIndex, 0);
    else if (event.key === "End") seek(roundIndex, end);
    else if (event.key === "PageUp") useAppStore.getState().step(-10_000);
    else if (event.key === "PageDown") useAppStore.getState().step(10_000);
    else return;
    event.preventDefault();
  };

  const hoverEvent = hover?.event ?? null;
  return (
    <div
      ref={root}
      className={styles.scrubber}
      role="slider"
      tabIndex={0}
      aria-label="Round time"
      aria-valuemin={0}
      aria-valuemax={Math.round(end)}
      aria-valuenow={Math.round(Math.min(tMs, end))}
      aria-valuetext={formatClock(tMs)}
      data-testid="scrubber"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onPointerLeave={() => setHover(null)}
      onKeyDown={onKeyDown}
    >
      <div className={styles.lane}>
        <Ticks
          match={match}
          round={round}
          onHover={setHover}
          onJump={(event) => seek(roundIndex, event.tMs)}
        />
      </div>
      <div className={styles.markers}>
        {scrubberMarkerSlots.map(({ id, Component }) => (
          <Component key={id} match={match} round={round} />
        ))}
      </div>
      <div className={styles.rail} ref={track}>
        <div className={styles.fill} />
        <div className={styles.thumb} data-testid="scrubber-thumb" />
        {hover ? <div className={styles.hoverLine} style={{ left: `${hover.u * 100}%` }} /> : null}
      </div>
      {hover ? (
        <div
          className={styles.bubble}
          style={{ left: `${hover.u * 100}%` }}
          data-align={hover.u < 0.18 ? "start" : hover.u > 0.82 ? "end" : "centre"}
          role="tooltip"
        >
          <span className={styles.bubbleTime}>{formatClock(hover.tMs)}</span>
          {hoverEvent ? (
            <span className={styles.bubbleText}>
              {eventKindLabel(hoverEvent)}: {describeEvent(match, hoverEvent)}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
