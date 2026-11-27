import type { MatchTimeline, Round } from "@/contract/match-timeline";
import { sideOfTeam } from "../engine/roundIndex";

/** Three letters that tell two teams apart at a glance ("Team Alpha" -> "ALP"). */
export function teamShortName(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  const meaningful = words.length > 1 && /^(team|the)$/i.test(words[0]!) ? words.slice(1) : words;
  const base = (meaningful.join("") || name).replace(/[^\p{L}\p{N}]/gu, "");
  return Array.from(base).slice(0, 3).join("").toUpperCase() || "?";
}

const END_REASONS: Record<NonNullable<Round["end_reason"]>, string> = {
  elimination: "elimination",
  spike_detonated: "spike detonated",
  spike_defused: "spike defused",
  time_expired: "time expired",
  surrender: "surrender",
};

export function endReasonLabel(reason: Round["end_reason"]): string | null {
  return reason ? END_REASONS[reason] : null;
}

export interface RoundSummary {
  /** The round's own number (may repeat or skip; not the index). */
  number: number;
  attackerName: string;
  defenderName: string;
  attackerCode: string;
  winnerName: string | null;
  /** The side the winning team played in this round. */
  winnerSide: "attacker" | "defender" | null;
  endReason: string | null;
  /** "ALP 4 - 3 BET" after this round, or null when the file has no score. */
  scoreText: string | null;
  /** One sentence of plain facts, for the tooltip and the accessible name. */
  description: string;
}

const teamName = (match: MatchTimeline, teamId: string) =>
  match.teams.find((t) => t.id === teamId)?.name ?? teamId;

/** The plain facts about a round for its chip: who attacked, who won and how, and the score. Never why. */
export function summariseRound(match: MatchTimeline, roundIndex: number): RoundSummary | null {
  const round = match.rounds[roundIndex];
  if (!round) return null;
  const defenderId =
    match.teams.find((team) => sideOfTeam(round, team.id) === "defender")?.id ?? round.attacking_team_id;
  const attackerName = teamName(match, round.attacking_team_id);
  const defenderName = teamName(match, defenderId);
  const winnerName = round.winner_team_id ? teamName(match, round.winner_team_id) : null;
  const winnerSide = round.winner_team_id ? sideOfTeam(round, round.winner_team_id) : null;
  const endReason = endReasonLabel(round.end_reason);

  const scoreText = round.score_after
    ? match.teams
        .map((team) => `${teamShortName(team.name)} ${round.score_after?.[team.id] ?? "?"}`)
        .join(" - ")
    : null;

  const parts = [`Round ${round.number}`, `${attackerName} attacked`];
  parts.push(winnerName ? `${winnerName} won${endReason ? ` (${endReason})` : ""}` : "no winner recorded");
  if (scoreText) parts.push(`score ${scoreText}`);
  return {
    number: round.number,
    attackerName,
    defenderName,
    attackerCode: teamShortName(attackerName),
    winnerName,
    winnerSide,
    endReason,
    scoreText,
    description: parts.join(", "),
  };
}
