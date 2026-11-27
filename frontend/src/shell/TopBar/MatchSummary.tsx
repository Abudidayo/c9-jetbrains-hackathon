import { teamDisplayName } from "@/import/names";
import { sourceLabel } from "@/import/sourceLabel";
import { useAppStore } from "@/store";
import styles from "./MatchSummary.module.css";

/** Map name, team names, round count and the synthetic badge for the loaded match. */
export function MatchSummary() {
  const match = useAppStore((s) => s.match);
  const status = useAppStore((s) => s.matchStatus);
  const errors = useAppStore((s) => s.matchErrors);

  if (status === "error") {
    return (
      <div className={styles.summary} role="alert">
        <span className={styles.error}>Match failed to load</span>
        <span className={styles.muted} title={errors.join("\n")}>
          {errors[0] ?? "Unknown error"}
        </span>
      </div>
    );
  }

  if (!match) {
    return (
      <div className={styles.summary} aria-live="polite">
        <span className={styles.map} data-testid="match-map">
          {status === "loading" ? "Loading match" : "No map loaded"}
        </span>
        <span className={styles.muted}>
          {status === "loading" ? "Reading the sample match..." : "Import a match to begin"}
        </span>
      </div>
    );
  }

  const [teamA, teamB] = match.teams;
  const rounds = match.rounds.length;
  const source = sourceLabel(match);
  return (
    <div className={styles.summary}>
      <span className={styles.map} data-testid="match-map">
        {match.match.map.name}
      </span>
      <span className={styles.teams} data-testid="match-teams">
        {teamDisplayName(teamA, 0)}
        <span className={styles.vs}>vs</span>
        {teamDisplayName(teamB, 1)}
      </span>
      <span className={styles.muted} data-testid="match-rounds">
        {rounds} {rounds === 1 ? "round" : "rounds"}
      </span>
      {source ? (
        <span className={styles.source} data-testid="match-source" title="Where this match came from.">
          {source}
        </span>
      ) : null}
      {match.synthetic ? (
        <span
          className={styles.badge}
          data-testid="synthetic-badge"
          title="Hand-written data. Not from a real match."
        >
          Synthetic sample
        </span>
      ) : null}
    </div>
  );
}
