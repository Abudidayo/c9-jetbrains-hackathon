import type { MatchTimeline } from "@/contract/match-timeline";
import { useAppStore } from "@/store";
import type { Observation } from "../types";
import { eligibleRounds } from "./grouping";
import { formatMoment } from "./kinds";
import { useFeedbackUi } from "./panelStore";
import styles from "./FeedbackPanel.module.css";

/**
 * The "k of n rounds" meter: one pip per round the team played on that side, in round order. A filled pip is a round
 * where it was seen and jumps to the round's first moment; an empty pip jumps to the start of that round, so the user
 * can look at what happened there instead. The round on screen is marked.
 */
export function RoundPips({ match, observation }: { match: MatchTimeline; observation: Observation }) {
  const roundIndex = useAppStore((s) => s.roundIndex);
  const rounds = eligibleRounds(match, observation);

  if (rounds === null) {
    // The round list could not be rebuilt, so show the counts only: k filled, n - k empty, nothing to click.
    return (
      <span className={styles.pips} aria-hidden="true">
        {Array.from({ length: observation.n }, (_, i) => (
          <span key={i} className={styles.pipStatic} data-hit={i < observation.k} />
        ))}
      </span>
    );
  }

  const seen = new Map(observation.rounds.map((ref) => [ref.round_index, ref]));
  return (
    <span
      className={styles.pips}
      role="group"
      aria-label={`Rounds, ${observation.k} of ${observation.n} seen`}
    >
      {rounds.map((pip) => {
        const ref = seen.get(pip.roundIndex);
        const first = ref?.moments[0];
        const jumpTo = first?.t_ms ?? 0;
        const label = ref
          ? `Round ${pip.round}, seen. Jump to ${formatMoment(jumpTo)}.`
          : `Round ${pip.round}, not seen. Go to the start of the round.`;
        return (
          <button
            key={pip.roundIndex}
            type="button"
            className={styles.pip}
            data-hit={ref !== undefined}
            aria-label={label}
            title={label}
            aria-current={roundIndex === pip.roundIndex ? "true" : undefined}
            onClick={() => {
              useFeedbackUi.getState().select(observation.id);
              useFeedbackUi.getState().setCurrentMoment(
                first && ref
                  ? {
                      observationId: observation.id,
                      roundIndex: ref.round_index,
                      eventIndex: first.event_index,
                    }
                  : null,
              );
              useAppStore.getState().seek(pip.roundIndex, jumpTo, { play: false });
            }}
          >
            <span className={styles.pipDot} />
          </button>
        );
      })}
    </span>
  );
}
