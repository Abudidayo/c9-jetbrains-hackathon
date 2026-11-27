import type { MatchTimeline } from "@/contract/match-timeline";
import { useAppStore } from "@/store";
import { PLAYBACK_SPEEDS } from "@/store/playbackSlice";
import { BIG_STEP_MS, STEP_MS } from "../keyboard/usePlaybackKeyboard";
import type { RoundIndex } from "../engine/roundIndex";
import { ClockReadout } from "./ClockReadout";
import { summariseRound } from "./roundSummary";
import { ViewOptions } from "./ViewOptions";
import styles from "./TimelineStrip.module.css";

const Icon = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    {children}
  </svg>
);

/** Play / pause, step, time, speed, the score after the round, and "Next round" once a round has ended. */
export function Transport({ match, round }: { match: MatchTimeline; round: RoundIndex }) {
  const playing = useAppStore((s) => s.playing);
  const speed = useAppStore((s) => s.speed);
  const roundIndex = useAppStore((s) => s.roundIndex);
  const atEnd = useAppStore((s) => round.endMs > 0 && s.tMs >= round.endMs);
  const { togglePlay, step, setSpeed, goToRound } = useAppStore.getState();
  const hasNext = roundIndex < match.rounds.length - 1;
  const summary = summariseRound(match, roundIndex);

  const stepBy = (sign: 1 | -1) => (event: { shiftKey: boolean }) =>
    step(sign * (event.shiftKey ? BIG_STEP_MS : STEP_MS));

  return (
    <div className={styles.transport}>
      <button
        type="button"
        className={styles.play}
        onClick={togglePlay}
        aria-label={playing ? "Pause" : atEnd ? "Replay round" : "Play"}
        title={`${playing ? "Pause" : atEnd ? "Replay round" : "Play"} (Space)`}
        aria-keyshortcuts="Space"
        data-testid="play-toggle"
      >
        {playing ? (
          <Icon>
            <path d="M4.5 3h2.5v10H4.5zM9 3h2.5v10H9z" fill="currentColor" />
          </Icon>
        ) : (
          <Icon>
            <path d="M4.5 3v10l8-5z" fill="currentColor" />
          </Icon>
        )}
      </button>
      <button
        type="button"
        className={styles.iconButton}
        onClick={stepBy(-1)}
        aria-label="Back 1 second"
        title="Back 1 s (Left arrow), Shift: 5 s"
      >
        <Icon>
          <path d="M8.5 4 4 8l4.5 4zM13 4 8.5 8l4.5 4z" fill="currentColor" />
        </Icon>
      </button>
      <button
        type="button"
        className={styles.iconButton}
        onClick={stepBy(1)}
        aria-label="Forward 1 second"
        title="Forward 1 s (Right arrow), Shift: 5 s"
      >
        <Icon>
          <path d="M7.5 4 12 8l-4.5 4zM3 4l4.5 4L3 12z" fill="currentColor" />
        </Icon>
      </button>
      <ClockReadout endMs={round.endMs} />
      <div className={styles.speeds} role="radiogroup" aria-label="Playback speed">
        {PLAYBACK_SPEEDS.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={speed === value}
            className={`${styles.speed} ${speed === value ? styles.speedActive : ""}`}
            onClick={() => setSpeed(value)}
          >
            {value}x
          </button>
        ))}
      </div>
      <span className={styles.roundText} data-testid="playback-round">
        Round {summary?.number ?? roundIndex + 1} of {match.rounds.length}
      </span>
      <span className={styles.spacer} />
      {summary?.scoreText ? (
        <span className={styles.score} title="Score after this round" data-testid="playback-score">
          {summary.scoreText}
        </span>
      ) : null}
      <button
        type="button"
        className={`${styles.textButton} ${styles.nextRound}`}
        style={{ visibility: atEnd && hasNext ? "visible" : "hidden" }}
        tabIndex={atEnd && hasNext ? 0 : -1}
        aria-hidden={!(atEnd && hasNext)}
        aria-label="Continue to next round"
        onClick={() => goToRound(roundIndex + 1)}
        data-testid="next-round-offer"
      >
        Next round
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
          <path
            d="m4 2.5 3.5 3.5L4 9.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <ViewOptions match={match} />
    </div>
  );
}
