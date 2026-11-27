import type { Moment, RoundRef } from "../types";
import { useAppStore } from "@/store";
import { formatMoment } from "./kinds";
import { useFeedbackUi } from "./panelStore";
import styles from "./FeedbackPanel.module.css";

/** Playback within this many ms of a chip's moment counts as "at" it (the time readout has a 100 ms resolution). */
const AT_MOMENT_MS = 50;

/**
 * Jumps playback to one moment of one round, paused, and selects the card it belongs to. The chip is marked current
 * while it was the last one used and playback is still at that moment.
 */
export function MomentChip({
  observationId,
  round,
  moment,
}: {
  observationId: string;
  round: RoundRef;
  moment: Moment;
}) {
  const used = useFeedbackUi((s) => s.currentMoment);
  const isLastUsed =
    used?.observationId === observationId &&
    used.roundIndex === round.round_index &&
    used.eventIndex === moment.event_index;
  const atMoment = useAppStore(
    (s) => isLastUsed && s.roundIndex === round.round_index && Math.abs(s.tMs - moment.t_ms) < AT_MOMENT_MS,
  );
  const current = isLastUsed && atMoment;
  const time = formatMoment(moment.t_ms);

  function jump() {
    const ui = useFeedbackUi.getState();
    ui.select(observationId);
    ui.setCurrentMoment({
      observationId,
      roundIndex: round.round_index,
      eventIndex: moment.event_index,
    });
    useAppStore.getState().seek(round.round_index, moment.t_ms, { play: false });
  }

  return (
    <button
      type="button"
      className={styles.chip}
      aria-current={current ? "true" : undefined}
      aria-label={`Round ${round.round}, ${time}: ${moment.label}. Jump to this moment.`}
      onClick={jump}
    >
      <span className={styles.chipTime}>{time}</span>
      <span className={styles.chipLabel}>{moment.label}</span>
    </button>
  );
}
