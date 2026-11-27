import type { MatchTimeline } from "@/contract/match-timeline";
import { openingCastAreas } from "./castAreas";
import { CAST_AREA_RADIUS, MIN_ELIGIBLE_ROUNDS, MIN_OBSERVED_ROUNDS, OPENING_WINDOW_MS } from "./constants";
import { buildMatchView, compareStrings, openingCasts, SkipLog } from "./context";
import { firstContactLocation, firstDeathPlayer } from "./kills";
import { openingUtilityOrder } from "./sequences";
import type { AnalyzeOptions, FeedbackReport, Observation } from "./types";

/** Highest k/n first, then kind, then id. Compares fractions by cross-multiplying, so no rounding is involved. */
const compareObservations = (a: Observation, b: Observation): number =>
  b.k * a.n - a.k * b.n || compareStrings(a.kind, b.kind) || compareStrings(a.id, b.id);

/**
 * Plain, checkable observations about ONE match. Pure: it does not change the input, read the clock or use randomness,
 * and the same match gives the same report. Every observation is a descriptive count of rounds of this match ("k of n")
 * with references to the rounds and events it counted. None of them says how a team usually plays, and none says that
 * something caused a round result.
 */
export function analyzeMatch(match: MatchTimeline, options: AnalyzeOptions = {}): FeedbackReport {
  const skips = new SkipLog();
  const view = buildMatchView(match, skips);
  const casts = openingCasts(view);

  const observations = [
    ...openingUtilityOrder(view, casts, skips),
    ...openingCastAreas(view, casts, skips, options),
    ...firstContactLocation(view, skips, options),
    ...firstDeathPlayer(view, skips),
  ].sort(compareObservations);

  let belowMinimum = 0;
  let sidesWithEnoughRounds = 0;
  for (const team of match.teams) {
    for (const side of ["attack", "defense"] as const) {
      const rounds = view.roundsOn(team.id, side).length;
      if (rounds >= MIN_ELIGIBLE_ROUNDS) sidesWithEnoughRounds += 1;
      else if (rounds > 0) belowMinimum += 1;
    }
  }
  skips.add(
    "side_below_minimum_rounds",
    "all",
    "team_sides",
    `These team sides had fewer than ${MIN_ELIGIBLE_ROUNDS} rounds in this match, so nothing is reported for them.`,
    belowMinimum,
  );

  let emptyReason: string | null = null;
  if (observations.length === 0) {
    if (match.rounds.length === 0) emptyReason = "The match has no rounds, so there is nothing to count.";
    else if (sidesWithEnoughRounds === 0) {
      emptyReason = `No team played ${MIN_ELIGIBLE_ROUNDS} or more rounds on the same side in this match, so nothing is reported.`;
    } else {
      emptyReason = `Nothing was seen in at least ${MIN_OBSERVED_ROUNDS} of at least ${MIN_ELIGIBLE_ROUNDS} comparable rounds of this match.`;
    }
  }

  return {
    match_id: match.match.id,
    generated_from: { rounds: match.rounds.length, source_kind: match.source.kind },
    parameters: {
      opening_window_ms: OPENING_WINDOW_MS,
      min_eligible_rounds: MIN_ELIGIBLE_ROUNDS,
      min_observed_rounds: MIN_OBSERVED_ROUNDS,
      cast_area_radius: CAST_AREA_RADIUS,
    },
    observations,
    skipped: skips.items(),
    empty_reason: emptyReason,
  };
}
