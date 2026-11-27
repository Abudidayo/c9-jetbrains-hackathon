import { useMemo } from "react";
import { useAppStore } from "@/store";
import { getRoundIndex } from "../engine/roundIndex";
import { usePlaybackKeyboard } from "../keyboard/usePlaybackKeyboard";
import { RoundPicker } from "./RoundPicker";
import { Scrubber } from "./Scrubber";
import { Transport } from "./Transport";
import styles from "./TimelineStrip.module.css";

/**
 * The bottom strip: round picker, transport and scrubber. It has a fixed height (the shell's `--timeline-height`):
 * every state - no match, an empty match, a round without tracks, playing, ended - fills the same box.
 */
export function TimelineStrip() {
  usePlaybackKeyboard();
  const match = useAppStore((s) => s.match);
  const status = useAppStore((s) => s.matchStatus);
  const errors = useAppStore((s) => s.matchErrors);
  const roundIndex = useAppStore((s) => s.roundIndex);
  const round = useMemo(() => (match ? getRoundIndex(match, roundIndex) : null), [match, roundIndex]);

  if (!match || !round) {
    const text = !match
      ? status === "loading"
        ? "Loading the match..."
        : status === "error"
          ? (errors[0] ?? "The match could not be loaded.")
          : "No match loaded. Import one to scrub through its rounds."
      : "This match has no rounds to play.";
    return (
      <section className={styles.strip} aria-label="Timeline">
        <div className={styles.empty} data-testid="timeline-empty">
          <p className={styles.emptyTitle}>{match ? "No rounds" : "No match loaded"}</p>
          <p className={styles.emptyText}>{text}</p>
        </div>
      </section>
    );
  }

  const noTracks = round.tracks.size === 0;
  return (
    <section className={styles.strip} aria-label="Timeline">
      <RoundPicker match={match} />
      <Transport match={match} round={round} />
      <div className={styles.scrubberRow}>
        <Scrubber match={match} round={round} />
        {noTracks ? (
          <p className={styles.note} data-testid="no-tracks-note">
            No player positions in this round; the events are still on the timeline.
          </p>
        ) : null}
      </div>
    </section>
  );
}
