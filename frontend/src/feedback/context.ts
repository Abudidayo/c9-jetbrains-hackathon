import type { Event, Id, MatchTimeline, Player, Point } from "@/contract/match-timeline";
import { OPENING_WINDOW_MS } from "./constants";
import type { Side, SkipCode, SkippedItem, ObservationKind } from "./types";

export const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface IndexedEvent {
  /** Index into the round's `events` array as given in the input. */
  index: number;
  event: Event;
}

export interface RoundView {
  /** Index into `match.rounds`. */
  index: number;
  number: number;
  attackingTeamId: Id;
  defendingTeamId: Id;
  winnerTeamId: Id | null;
  /** Sorted by `compareEvents`, so the order does not depend on how the source ordered events with equal times. */
  events: IndexedEvent[];
}

export interface MatchView {
  match: MatchTimeline;
  players: ReadonlyMap<Id, Player>;
  teamName: (teamId: Id) => string;
  /** Rounds with a known attacking team, ordered by round number. */
  rounds: RoundView[];
  roundsOn: (teamId: Id, side: Side) => RoundView[];
  playerName: (playerId: Id) => string;
}

const EVENT_TYPE_RANK: Record<Event["type"], number> = { ability_cast: 0, kill: 1, plant: 2, defuse: 3 };

/**
 * Orders events by time. Events with the same `t_ms` are ordered by what they say (type, player, victim, ability),
 * and only then by their position in the input, so a source that writes simultaneous events in a different order
 * gives the same observations. For simultaneous events the real order is not known; this order is a fixed convention.
 */
export function compareEvents(a: IndexedEvent, b: IndexedEvent): number {
  return (
    a.event.t_ms - b.event.t_ms ||
    EVENT_TYPE_RANK[a.event.type] - EVENT_TYPE_RANK[b.event.type] ||
    compareStrings(a.event.player_id ?? "", b.event.player_id ?? "") ||
    compareStrings(victimOf(a.event) ?? "", victimOf(b.event) ?? "") ||
    compareStrings(abilityNameOf(a.event) ?? "", abilityNameOf(b.event) ?? "") ||
    a.index - b.index
  );
}

function victimOf(event: Event): Id | null {
  return event.type === "kill" ? event.victim_id : null;
}

function abilityNameOf(event: Event): string | null {
  return event.type === "ability_cast" ? event.ability.name : null;
}

/** Collects what was left out, per code and kind. */
export class SkipLog {
  private readonly counts = new Map<string, SkippedItem>();

  add(
    code: SkipCode,
    kind: ObservationKind | "all",
    unit: SkippedItem["unit"],
    reason: string,
    count = 1,
  ): void {
    if (count <= 0) return;
    const key = `${kind}\u0000${code}`;
    const known = this.counts.get(key);
    if (known) known.count += count;
    else this.counts.set(key, { code, kind, reason, count, unit });
  }

  items(): SkippedItem[] {
    return [...this.counts.values()].sort(
      (a, b) => compareStrings(a.kind, b.kind) || compareStrings(a.code, b.code),
    );
  }
}

export function buildMatchView(match: MatchTimeline, skips: SkipLog): MatchView {
  const players = new Map<Id, Player>(match.players.map((p) => [p.id, p]));
  const teams = new Map(match.teams.map((t) => [t.id, t.name]));

  const rounds: RoundView[] = [];
  let unknownAttacker = 0;
  match.rounds.forEach((round, index) => {
    const defending = match.teams.find((t) => t.id !== round.attacking_team_id);
    if (!teams.has(round.attacking_team_id) || !defending) {
      unknownAttacker += 1;
      return;
    }
    const events = round.events.map((event, i) => ({ index: i, event })).sort(compareEvents);
    rounds.push({
      index,
      number: round.number,
      attackingTeamId: round.attacking_team_id,
      defendingTeamId: defending.id,
      winnerTeamId: round.winner_team_id,
      events,
    });
  });
  rounds.sort((a, b) => a.number - b.number || a.index - b.index);
  skips.add(
    "round_attacker_unknown",
    "all",
    "rounds",
    "The attacking team of these rounds is not one of the match's two teams, so their sides are unknown and they are left out.",
    unknownAttacker,
  );

  return {
    match,
    players,
    teamName: (teamId) => teams.get(teamId) ?? teamId,
    rounds,
    roundsOn: (teamId, side) =>
      rounds.filter((r) => (side === "attack" ? r.attackingTeamId : r.defendingTeamId) === teamId),
    playerName: (playerId) => players.get(playerId)?.name ?? playerId,
  };
}

/** An ability cast inside the opening window, with the facts the observations need. */
export interface OpeningCast {
  round: RoundView;
  eventIndex: number;
  t_ms: number;
  playerId: Id;
  /** Side of the caster in this round, null when the caster is not a known player of one of the two teams. */
  side: Side | null;
  teamId: Id | null;
  agent: string | null;
  ability: string | null;
  position: Point | null;
}

export function openingCasts(view: MatchView): OpeningCast[] {
  const casts: OpeningCast[] = [];
  for (const round of view.rounds) {
    for (const { index, event } of round.events) {
      if (event.type !== "ability_cast" || event.t_ms < 0 || event.t_ms > OPENING_WINDOW_MS) continue;
      const player = view.players.get(event.player_id);
      const teamId = player?.team_id ?? null;
      const side: Side | null =
        teamId === null
          ? null
          : teamId === round.attackingTeamId
            ? "attack"
            : teamId === round.defendingTeamId
              ? "defense"
              : null;
      casts.push({
        round,
        eventIndex: index,
        t_ms: event.t_ms,
        playerId: event.player_id,
        side,
        teamId: side === null ? null : teamId,
        agent: player?.agent?.name ?? null,
        ability: event.ability.name,
        position: event.position,
      });
    }
  }
  return casts;
}

/** A cast whose agent and ability are both known, so it can be compared with other casts. */
export type IdentifiedCast = OpeningCast & { agent: string; ability: string };

export function isIdentified(cast: OpeningCast): cast is IdentifiedCast {
  return cast.agent !== null && cast.ability !== null && cast.side !== null;
}

export const castKey = (cast: { agent: string; ability: string }): string => `${cast.agent}|${cast.ability}`;
export const castText = (cast: { agent: string; ability: string }): string => `${cast.agent} ${cast.ability}`;

export const ofRounds = (k: number, n: number, side: Side): string => `${k} of ${n} ${side} rounds`;
