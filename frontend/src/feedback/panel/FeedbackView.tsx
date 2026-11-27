import { useMemo, type KeyboardEvent } from "react";
import type { MatchTimeline } from "@/contract/match-timeline";
import { useAppStore } from "@/store";
import type { FeedbackReport } from "../types";
import { canAddToNotes } from "./addToNotes";
import { FilterBar } from "./FilterBar";
import { filterOptions, groupObservations, SIDE_NAMES, type ObservationGroup } from "./grouping";
import { ObservationCard } from "./ObservationCard";
import { useFeedbackUi } from "./panelStore";
import { sourceName } from "./kinds";
import { SkippedList } from "./SkippedList";
import styles from "./FeedbackPanel.module.css";

function ScopeNotice({ match }: { match: MatchTimeline }) {
  const rounds = match.rounds.length;
  return (
    <header className={styles.notice}>
      <p className={styles.noticeText}>
        These describe this match only ({rounds} {rounds === 1 ? "round" : "rounds"}). They are counts, not
        tested against other teams.
      </p>
      <p className={styles.source}>Source: {sourceName(match)}</p>
    </header>
  );
}

function NoObservations({ report }: { report: FeedbackReport }) {
  const { min_eligible_rounds: eligible, min_observed_rounds: observed } = report.parameters;
  return (
    <div className={styles.empty}>
      <h2 className={styles.emptyTitle}>Nothing met the bar in this match</h2>
      {report.empty_reason ? <p className={styles.emptyText}>{report.empty_reason}</p> : null}
      <p className={styles.emptyText}>
        An observation needs at least {eligible} eligible rounds and {observed} occurrences. Nothing is added
        to fill the list.
      </p>
    </div>
  );
}

function GroupList({ match, groups }: { match: MatchTimeline; groups: ObservationGroup[] }) {
  const board = useAppStore((s) => s.board);
  const notes = canAddToNotes(board, match);
  const notesDisabledReason = notes.ok ? null : notes.reason;
  return (
    <>
      {notesDisabledReason ? (
        <p className={styles.notice2}>Add to notes is off. {notesDisabledReason}</p>
      ) : null}
      {groups.map((group, index) => {
        const showTeam = index === 0 || groups[index - 1]?.teamId !== group.teamId;
        return (
          <section key={`${group.teamId}:${group.side}`} className={styles.group}>
            {showTeam ? <h2 className={styles.team}>{group.teamName}</h2> : null}
            <h3 className={styles.side}>{SIDE_NAMES[group.side]}</h3>
            <ul className={styles.cards}>
              {group.observations.map((observation) => (
                <ObservationCard
                  key={observation.id}
                  match={match}
                  observation={observation}
                  notesDisabledReason={notesDisabledReason}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

/** Moves focus between the cards' main buttons with the arrow keys; Home and End go to the first and last. */
function moveBetweenCards(event: KeyboardEvent<HTMLElement>) {
  const target = event.target as HTMLElement;
  if (!target.hasAttribute("data-feedback-card")) return;
  const cards = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-feedback-card]")];
  const at = cards.indexOf(target);
  const next =
    event.key === "ArrowDown"
      ? at + 1
      : event.key === "ArrowUp"
        ? at - 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? cards.length - 1
            : null;
  if (next === null) return;
  event.preventDefault();
  cards[Math.min(Math.max(next, 0), cards.length - 1)]?.focus();
}

/** The panel for one match and its report: the scope notice, filters, the observation cards and what was left out. */
export function FeedbackView({ match, report }: { match: MatchTimeline; report: FeedbackReport }) {
  const filters = useFeedbackUi((s) => s.filters);
  const options = useMemo(() => filterOptions(match, report), [match, report]);
  const groups = useMemo(() => groupObservations(match, report, filters), [match, report, filters]);
  const empty = report.observations.length === 0;
  const hasChoice = options.teams.length > 1 || options.sides.length > 1 || options.kinds.length > 1;

  return (
    <div
      className={styles.panel}
      onKeyDown={(event) => {
        if (event.key === "Escape" && useFeedbackUi.getState().selectedId !== null) {
          event.stopPropagation();
          useFeedbackUi.getState().select(null);
        }
      }}
    >
      <ScopeNotice match={match} />
      <div className={styles.scroll} onKeyDown={moveBetweenCards}>
        {!empty && hasChoice ? <FilterBar options={options} /> : null}
        {empty ? (
          <NoObservations report={report} />
        ) : groups.length === 0 ? (
          <div className={styles.empty}>
            <h2 className={styles.emptyTitle}>No observations match these filters</h2>
            <button
              type="button"
              className={styles.action}
              onClick={() => useFeedbackUi.getState().clearFilters()}
            >
              Show all
            </button>
          </div>
        ) : (
          <GroupList match={match} groups={groups} />
        )}
        <SkippedList items={report.skipped} defaultOpen={empty} />
      </div>
    </div>
  );
}
