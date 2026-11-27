import type { MatchTimeline } from "@/contract/match-timeline";
import type { FeedbackReport, Observation, RoundRef, Side } from "../types";
import type { FeedbackFilters } from "./panelStore";
import { PANEL_KINDS, panelKindOf, type PanelKind } from "./kinds";

export const SIDE_ORDER: readonly Side[] = ["attack", "defense"];
export const SIDE_NAMES: Record<Side, string> = { attack: "Attack", defense: "Defense" };

export interface ObservationGroup {
  teamId: string;
  teamName: string;
  side: Side;
  observations: Observation[];
}

/** What the filter chips can offer: only values that some observation has. */
export interface FilterOptions {
  teams: { id: string; name: string }[];
  sides: Side[];
  kinds: PanelKind[];
}

export function filterOptions(match: MatchTimeline, report: FeedbackReport): FilterOptions {
  const teams = new Set(report.observations.map((o) => o.team_id));
  const sides = new Set(report.observations.map((o) => o.side));
  const kinds = new Set(report.observations.map(panelKindOf));
  return {
    teams: match.teams.filter((t) => teams.has(t.id)).map((t) => ({ id: t.id, name: t.name })),
    sides: SIDE_ORDER.filter((s) => sides.has(s)),
    kinds: PANEL_KINDS.filter((k) => kinds.has(k)),
  };
}

export function matchesFilters(observation: Observation, filters: FeedbackFilters): boolean {
  return (
    (filters.teamId === null || observation.team_id === filters.teamId) &&
    (filters.side === null || observation.side === filters.side) &&
    (filters.kind === null || panelKindOf(observation) === filters.kind)
  );
}

/**
 * Observations by team (in the match's team order), then side (attack first). Inside a group the report's own order
 * stays: most rounds first, then kind, then id. Groups with nothing in them are left out.
 */
export function groupObservations(
  match: MatchTimeline,
  report: FeedbackReport,
  filters: FeedbackFilters,
): ObservationGroup[] {
  const groups: ObservationGroup[] = [];
  for (const team of match.teams) {
    for (const side of SIDE_ORDER) {
      const observations = report.observations.filter(
        (o) => o.team_id === team.id && o.side === side && matchesFilters(o, filters),
      );
      if (observations.length > 0) groups.push({ teamId: team.id, teamName: team.name, side, observations });
    }
  }
  return groups;
}

/** One round the pattern could have shown up in, in round order. */
export interface PipRound {
  roundIndex: number;
  round: number;
}

/**
 * The n rounds a team played on a side, ordered by round number: the same set the analysis counts (rounds with a known
 * attacking team). Returns null if the count does not agree with `n`, so the card can fall back to an honest plain meter.
 */
export function eligibleRounds(match: MatchTimeline, observation: Observation): PipRound[] | null {
  const known = new Set(match.teams.map((t) => t.id));
  const rounds = match.rounds
    .map((round, roundIndex) => ({ round, roundIndex }))
    .filter(({ round }) => known.has(round.attacking_team_id))
    .filter(({ round }) => {
      const attacking = round.attacking_team_id === observation.team_id;
      return observation.side === "attack" ? attacking : !attacking;
    })
    .sort((a, b) => a.round.number - b.round.number || a.roundIndex - b.roundIndex)
    .map(({ round, roundIndex }) => ({ roundIndex, round: round.number }));
  return rounds.length === observation.n ? rounds : null;
}

/** Plain fact about a round result, with no reason attached. */
export function roundResult(match: MatchTimeline, ref: RoundRef): string {
  if (ref.winner_team_id === null) return `Round ${ref.round} - result not recorded`;
  const name = match.teams.find((t) => t.id === ref.winner_team_id)?.name ?? ref.winner_team_id;
  return `Round ${ref.round} - ${name} won`;
}
