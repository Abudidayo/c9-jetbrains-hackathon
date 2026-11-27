import type { MatchTimeline, Point } from "@/contract/match-timeline";
import type { Moment, Observation, RoundRef } from "../types";

/** What one ring on the map stands for. */
export type HighlightEventKind = "cast" | "kill" | "plant" | "defuse";

export interface HighlightRing {
  /** Stable within one observation and round: `${round_index}:${event_index}`. */
  key: string;
  point: Point;
  eventKind: HighlightEventKind;
  /** 1-based place among the round's moments of this observation. */
  order: number;
  t_ms: number;
  /** Hover wording. Casts say where the caster stood, never where the ability landed. */
  tooltip: string;
}

export interface HighlightModel {
  /** Rings for the current round's moments; empty when the observation has no such round. */
  rings: HighlightRing[];
  /** The group's area, for cast-area observations: a circle of the grouping radius around the group's centre. */
  area: { center: Point; radius: number } | null;
}

export const NO_HIGHLIGHT: HighlightModel = { rings: [], area: null };

/**
 * The position a moment is drawn at, and what kind of event it is. Casts use the caster's position and kills the
 * victim's, which is what the analysis used to name areas; a plant or defuse its own position. Null when the event
 * is missing or has no position (nothing is drawn then, and nothing is guessed).
 */
export function momentPosition(
  match: MatchTimeline,
  roundIndex: number,
  moment: Moment,
): { point: Point; eventKind: HighlightEventKind } | null {
  const event = match.rounds[roundIndex]?.events[moment.event_index];
  if (!event) return null;
  switch (event.type) {
    case "ability_cast":
      return event.position ? { point: event.position, eventKind: "cast" } : null;
    case "kill":
      return event.victim_position ? { point: event.victim_position, eventKind: "kill" } : null;
    case "plant":
      return event.position ? { point: event.position, eventKind: "plant" } : null;
    case "defuse":
      return event.position ? { point: event.position, eventKind: "defuse" } : null;
  }
}

function tooltipFor(
  match: MatchTimeline,
  ref: RoundRef,
  moment: Moment,
  eventKind: HighlightEventKind,
): string {
  if (eventKind === "cast") {
    const player = moment.player_id ? match.players.find((p) => p.id === moment.player_id) : undefined;
    const event = match.rounds[ref.round_index]?.events[moment.event_index];
    const ability = event?.type === "ability_cast" ? (event.ability.name ?? event.ability.slot) : null;
    const who = [player?.agent?.name, ability].filter(Boolean).join(" ");
    return who === "" ? "Cast from here" : `${who} - cast from here`;
  }
  return moment.label;
}

/**
 * What to draw for the selected observation while the given round is on screen. Only the moments of that round get
 * rings (a round the observation does not include shows none), in the order the analysis lists them.
 */
export function highlightFor(
  match: MatchTimeline,
  observation: Observation | null,
  roundIndex: number,
): HighlightModel {
  if (!observation) return NO_HIGHLIGHT;
  const ref = observation.rounds.find((r) => r.round_index === roundIndex);
  const rings: HighlightRing[] = [];
  ref?.moments.forEach((moment, i) => {
    const where = momentPosition(match, roundIndex, moment);
    if (!where) return;
    rings.push({
      key: `${roundIndex}:${moment.event_index}`,
      point: where.point,
      eventKind: where.eventKind,
      order: i + 1,
      t_ms: moment.t_ms,
      tooltip: tooltipFor(match, ref, moment, where.eventKind),
    });
  });
  const area =
    observation.kind === "opening_cast_area"
      ? { center: observation.detail.centroid, radius: observation.detail.radius }
      : null;
  return { rings, area };
}

/** The point a note for this observation is placed at: its first moment's position, else null. */
export function firstMomentPoint(match: MatchTimeline, observation: Observation): Point | null {
  const ref = observation.rounds[0];
  const moment = ref?.moments[0];
  if (!ref || !moment) return null;
  return momentPosition(match, ref.round_index, moment)?.point ?? null;
}
