import type { Point } from "@/contract/match-timeline";
import { CAST_AREA_RADIUS, MIN_ELIGIBLE_ROUNDS, MIN_OBSERVED_ROUNDS, OPENING_WINDOW_MS } from "./constants";
import {
  castKey,
  castText,
  compareStrings,
  isIdentified,
  ofRounds,
  type IdentifiedCast,
  type MatchView,
  type OpeningCast,
  type SkipLog,
} from "./context";
import type { AnalyzeOptions, Observation, RoundRef, Side } from "./types";

/**
 * opening_cast_area.
 *
 * For each team and side: casts of the same agent + ability in the opening window are grouped when their CASTER
 * positions are within CAST_AREA_RADIUS of each other (every pair in a group, "complete linkage"). A group holds at
 * most one cast per round, so k counts rounds. Groups are built greedily: the anchor that collects the most rounds
 * wins, its casts are removed, and the search repeats on what is left. Ties go to the earliest cast, so the result
 * does not depend on input order.
 *
 * The position is where the caster stood. Nothing here says where the ability landed.
 * Casts without a position are left out and counted; they never count as a match.
 */

interface PositionedCast {
  cast: IdentifiedCast;
  position: Point;
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

function groupByDistance(casts: PositionedCast[]): PositionedCast[][] {
  const groups: PositionedCast[][] = [];
  let remaining = casts;
  while (remaining.length >= MIN_OBSERVED_ROUNDS) {
    let best: PositionedCast[] = [];
    for (const anchor of remaining) {
      const group = [anchor];
      const nearest = remaining
        .filter((c) => c !== anchor)
        .map((c) => ({ c, d: distance(c.position, anchor.position) }))
        .sort((a, b) => a.d - b.d); // stable: ties keep the (round, event) order
      for (const { c } of nearest) {
        if (group.some((m) => m.cast.round === c.cast.round)) continue;
        if (group.every((m) => distance(m.position, c.position) <= CAST_AREA_RADIUS)) group.push(c);
      }
      if (group.length > best.length) best = group;
    }
    if (best.length < MIN_OBSERVED_ROUNDS) break;
    groups.push(best);
    remaining = remaining.filter((c) => !best.includes(c));
  }
  return groups;
}

export function openingCastAreas(
  view: MatchView,
  casts: OpeningCast[],
  skips: SkipLog,
  options: AnalyzeOptions,
): Observation[] {
  skips.add(
    "cast_identity_unknown",
    "opening_cast_area",
    "casts",
    "These opening casts have no agent, no ability name or no known caster, so they cannot be compared and are left out of the areas.",
    casts.filter((c) => !isIdentified(c)).length,
  );
  const identified = casts.filter(isIdentified);
  skips.add(
    "cast_position_unavailable",
    "opening_cast_area",
    "casts",
    "These opening casts have no position in the match data, so they are left out of the areas.",
    identified.filter((c) => c.position === null).length,
  );

  const mapId = view.match.match.map.id;
  const observations: Observation[] = [];
  for (const team of view.match.teams) {
    for (const side of ["attack", "defense"] as const satisfies Side[]) {
      const sideRounds = view.roundsOn(team.id, side);
      const n = sideRounds.length;
      if (n < MIN_ELIGIBLE_ROUNDS) continue;

      const byAbility = new Map<string, PositionedCast[]>();
      for (const cast of identified) {
        if (cast.teamId !== team.id || cast.side !== side || cast.position === null) continue;
        const list = byAbility.get(castKey(cast)) ?? [];
        list.push({ cast, position: cast.position });
        byAbility.set(castKey(cast), list);
      }

      for (const [key, list] of [...byAbility].sort((a, b) => compareStrings(a[0], b[0]))) {
        for (const group of groupByDistance(list)) {
          const members = [...group].sort(
            (a, b) => a.cast.round.number - b.cast.round.number || a.cast.eventIndex - b.cast.eventIndex,
          );
          const first = members[0];
          if (!first) continue;
          const labels = new Set(
            mapId !== null && options.describeArea
              ? members.map((m) => options.describeArea?.(mapId, m.position) ?? null)
              : [null],
          );
          const [only] = labels;
          const areaLabel = labels.size === 1 && only !== undefined ? only : null;
          const rounds: RoundRef[] = members.map(({ cast }) => ({
            round: cast.round.number,
            round_index: cast.round.index,
            winner_team_id: cast.round.winnerTeamId,
            moments: [
              {
                t_ms: cast.t_ms,
                player_id: cast.playerId,
                event_index: cast.eventIndex,
                label: `${castText(cast)} cast from here`,
              },
            ],
          }));
          const k = members.length;
          let max = 0;
          for (const a of members)
            for (const b of members) max = Math.max(max, distance(a.position, b.position));
          observations.push({
            id: `opening_cast_area:${team.id}:${side}:${key}:r${first.cast.round.number}t${first.cast.t_ms}`,
            kind: "opening_cast_area",
            team_id: team.id,
            side,
            sentence: `${castText(first.cast)} was cast from ${areaLabel ?? "the same area"} by ${team.name} in the first ${OPENING_WINDOW_MS / 1000} s of ${ofRounds(k, n, side)}.`,
            k,
            n,
            unit: "rounds",
            rounds,
            detail: {
              cast: { agent: first.cast.agent, ability: first.cast.ability },
              window_ms: OPENING_WINDOW_MS,
              radius: CAST_AREA_RADIUS,
              position_kind: "caster",
              centroid: {
                x: members.reduce((s, m) => s + m.position.x, 0) / k,
                y: members.reduce((s, m) => s + m.position.y, 0) / k,
              },
              max_distance: max,
              area_label: areaLabel,
            },
          });
        }
      }
    }
  }
  return observations;
}
