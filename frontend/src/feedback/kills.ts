import type { Id, KillEvent, PlantEvent } from "@/contract/match-timeline";
import { MIN_ELIGIBLE_ROUNDS, MIN_OBSERVED_ROUNDS } from "./constants";
import { compareStrings, ofRounds, type MatchView, type RoundView, type SkipLog } from "./context";
import type { AnalyzeOptions, Observation, RoundRef, Side } from "./types";

interface Located<T> {
  round: RoundView;
  eventIndex: number;
  event: T;
}

function kills(round: RoundView): Located<KillEvent>[] {
  return round.events.flatMap(({ index, event }) =>
    event.type === "kill" ? [{ round, eventIndex: index, event }] : [],
  );
}

const roundRef = (round: RoundView, moment: RoundRef["moments"][number]): RoundRef => ({
  round: round.number,
  round_index: round.index,
  winner_team_id: round.winnerTeamId,
  moments: [moment],
});

/** Groups items by a key and keeps the groups with at least MIN_OBSERVED_ROUNDS rounds, in key order. */
function recurring<T extends { round: RoundView }>(items: { key: string; item: T }[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const { key, item } of items) groups.set(key, [...(groups.get(key) ?? []), item]);
  return [...groups]
    .filter(([, list]) => list.length >= MIN_OBSERVED_ROUNDS)
    .sort((a, b) => compareStrings(a[0], b[0]))
    .map(([key, list]) => [key, [...list].sort((a, b) => a.round.number - b.round.number)]);
}

/**
 * first_contact_location: where the first kill of each attack round happened, and which site was planted.
 *
 * "First kill" is the earliest kill event of the round, whoever got it. Its area is where the victim was when they
 * died (`victim_position`), named by the injected `describeArea`; without it this part is skipped and counted. For
 * both parts n is all of the team's attack rounds. A round with no kill or no plant is in n and never in k.
 */
export function firstContactLocation(
  view: MatchView,
  skips: SkipLog,
  options: AnalyzeOptions,
): Observation[] {
  const mapId = view.match.match.map.id;
  const describe = options.describeArea;
  const observations: Observation[] = [];

  for (const team of view.match.teams) {
    const attackRounds = view.roundsOn(team.id, "attack");
    const n = attackRounds.length;
    const side: Side = "attack";
    if (n < MIN_ELIGIBLE_ROUNDS) continue;

    // First kill area.
    const firstKills = attackRounds.flatMap((round) => kills(round).slice(0, 1));
    if (!describe || mapId === null) {
      skips.add(
        "area_labeller_unavailable",
        "first_contact_location",
        "rounds",
        "No area names are available for this map, so where the first kill happened is not reported.",
        firstKills.length,
      );
    } else {
      const labelled: { key: string; item: Located<KillEvent> }[] = [];
      for (const item of firstKills) {
        const at = item.event.victim_position;
        if (at === null) {
          skips.add(
            "kill_position_unavailable",
            "first_contact_location",
            "kills",
            "The match data has no position for the victim of these first kills, so they are left out.",
          );
          continue;
        }
        const label = describe(mapId, at);
        if (label === null) {
          skips.add(
            "area_not_labelled",
            "first_contact_location",
            "kills",
            "The map has no area name for the position of these first kills, so they are left out.",
          );
          continue;
        }
        labelled.push({ key: label, item });
      }
      for (const [label, list] of recurring(labelled)) {
        const k = list.length;
        observations.push({
          id: `first_contact_location:${team.id}:${side}:first_kill:${label}`,
          kind: "first_contact_location",
          team_id: team.id,
          side,
          sentence: `The first kill of the round happened in ${label} in ${ofRounds(k, n, side)} of ${team.name}.`,
          k,
          n,
          unit: "rounds",
          rounds: list.map(({ round, eventIndex, event }) =>
            roundRef(round, {
              t_ms: event.t_ms,
              player_id: event.player_id,
              event_index: eventIndex,
              label: `First kill: ${view.playerName(event.victim_id)} died${event.player_id ? ` to ${view.playerName(event.player_id)}` : ""}`,
            }),
          ),
          detail: { subject: "first_kill_area", area_label: label, position_kind: "victim" },
        });
      }
    }

    // Plant site.
    const planted: { key: string; item: Located<PlantEvent> }[] = [];
    for (const round of attackRounds) {
      for (const { index, event } of round.events) {
        if (event.type !== "plant") continue;
        if (event.site === null) {
          skips.add(
            "plant_site_unknown",
            "first_contact_location",
            "plants",
            "The match data does not say which site these plants were on, so they are left out.",
          );
        } else {
          planted.push({ key: event.site, item: { round, eventIndex: index, event } });
        }
        break; // only the first plant of a round
      }
    }
    for (const [site, list] of recurring(planted)) {
      const first = list[0]?.event;
      if (first?.site == null) continue;
      const k = list.length;
      observations.push({
        id: `first_contact_location:${team.id}:${side}:plant:${site}`,
        kind: "first_contact_location",
        team_id: team.id,
        side,
        sentence: `${team.name} planted on site ${site} in ${ofRounds(k, n, side)}.`,
        k,
        n,
        unit: "rounds",
        rounds: list.map(({ round, eventIndex, event }) =>
          roundRef(round, {
            t_ms: event.t_ms,
            player_id: event.player_id,
            event_index: eventIndex,
            label: `Plant on site ${site}`,
          }),
        ),
        detail: { subject: "plant_site", site: first.site },
      });
    }
  }
  return observations;
}

/**
 * first_death_player: the same player is the first of their team to die in k of the n rounds the team played on a
 * side. A round in which the team lost nobody is in n and never in k. Said as a fact to review, not as a cause.
 */
export function firstDeathPlayer(view: MatchView, skips: SkipLog): Observation[] {
  let unknownVictims = 0;
  for (const round of view.rounds) {
    unknownVictims += kills(round).filter((k) => !view.players.has(k.event.victim_id)).length;
  }
  skips.add(
    "victim_unknown",
    "first_death_player",
    "kills",
    "These kills name a victim who is not a known player of the match, so they are left out.",
    unknownVictims,
  );

  const observations: Observation[] = [];
  for (const team of view.match.teams) {
    for (const side of ["attack", "defense"] as const) {
      const sideRounds = view.roundsOn(team.id, side);
      const n = sideRounds.length;
      if (n < MIN_ELIGIBLE_ROUNDS) continue;

      const firstDeaths = sideRounds.flatMap((round) =>
        kills(round)
          .filter((k) => view.players.get(k.event.victim_id)?.team_id === team.id)
          .slice(0, 1),
      );
      for (const [victimId, list] of recurring(firstDeaths.map((item) => ({ key: victimOf(item), item })))) {
        const k = list.length;
        const player = view.players.get(victimId);
        const name = player?.name ?? victimId;
        observations.push({
          id: `first_death_player:${team.id}:${side}:${victimId}`,
          kind: "first_death_player",
          team_id: team.id,
          side,
          sentence: `${name}${player?.agent ? ` (${player.agent.name})` : ""} was the first ${team.name} player to die in ${ofRounds(k, n, side)}.`,
          k,
          n,
          unit: "rounds",
          rounds: list.map(({ round, eventIndex, event }) =>
            roundRef(round, {
              t_ms: event.t_ms,
              player_id: event.victim_id,
              event_index: eventIndex,
              label: `${name} died${event.player_id ? ` to ${view.playerName(event.player_id)}` : ""}`,
            }),
          ),
          detail: {
            player_id: victimId,
            player_name: name,
            agent: player?.agent?.name ?? null,
          },
        });
      }
    }
  }
  return observations;
}

const victimOf = (item: Located<KillEvent>): Id => item.event.victim_id;
