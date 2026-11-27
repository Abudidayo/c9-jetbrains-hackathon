import { useEffect, useRef, useState } from "react";
import type { MatchTimeline } from "@/contract/match-timeline";
import type { Observation } from "../types";
import { addObservationToNotes } from "./addToNotes";
import { roundResult } from "./grouping";
import { KIND_LABELS, panelKindOf } from "./kinds";
import { MomentChip } from "./MomentChip";
import { useFeedbackUi } from "./panelStore";
import { RoundPips } from "./RoundPips";
import styles from "./FeedbackPanel.module.css";

/** How long "Added to notes" stays on the button. */
const ADDED_MS = 2500;

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 12 12"
      width="12"
      height="12"
      aria-hidden="true"
      className={styles.chevron}
      data-open={open}
    >
      <path
        d="M3 4.5 6 7.5 9 4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ObservationCard({
  match,
  observation,
  notesDisabledReason,
}: {
  match: MatchTimeline;
  observation: Observation;
  /** Why "Add to notes" is off for every card right now, or null. */
  notesDisabledReason: string | null;
}) {
  const selected = useFeedbackUi((s) => s.selectedId === observation.id);
  const [expanded, setExpanded] = useState(false);
  const [added, setAdded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function addToNotes() {
    if (!addObservationToNotes(match, observation)) return;
    setAdded(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAdded(false), ADDED_MS);
  }

  const roundsId = `rounds-${observation.id}`;
  return (
    <li className={styles.card} data-selected={selected}>
      <button
        type="button"
        className={styles.cardMain}
        data-feedback-card=""
        aria-pressed={selected}
        onClick={() => useFeedbackUi.getState().select(selected ? null : observation.id)}
      >
        <span className={styles.kind}>{KIND_LABELS[panelKindOf(observation)]}</span>
        <span className={styles.sentence}>{observation.sentence}</span>
      </button>

      <div className={styles.meter}>
        <RoundPips match={match} observation={observation} />
        <span className={styles.meterText}>
          {observation.k} of {observation.n} rounds
        </span>
      </div>

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.action}
          disabled={notesDisabledReason !== null}
          title={notesDisabledReason ?? undefined}
          onClick={addToNotes}
        >
          {added ? "Added to notes" : "Add to notes"}
        </button>
        <button
          type="button"
          className={`${styles.action} ${styles.disclosure}`}
          aria-expanded={expanded}
          aria-controls={roundsId}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Hide rounds" : "Show rounds"}
          <Chevron open={expanded} />
        </button>
        <span role="status" className="visually-hidden">
          {added ? "Added to notes" : ""}
        </span>
      </div>

      {expanded ? (
        <ul className={styles.rounds} id={roundsId} aria-label="Rounds where this was seen">
          {observation.rounds.map((ref) => (
            <li key={ref.round_index} className={styles.roundRow}>
              <p className={styles.roundTitle}>{roundResult(match, ref)}</p>
              <div className={styles.chips}>
                {ref.moments.map((moment) => (
                  <MomentChip
                    key={moment.event_index}
                    observationId={observation.id}
                    round={ref}
                    moment={moment}
                  />
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
