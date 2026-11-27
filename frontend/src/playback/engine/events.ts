import type { MatchTimeline } from "@/contract/match-timeline";
import { getAgentById, getAgentByName } from "@/maps";
import type { RoundIndex } from "./roundIndex";
import { getMatchIndex } from "./roundIndex";
import { firstIndexAtOrAfter, lastIndexAtOrBefore } from "./sampling";
import type { RoundEvent } from "./types";

/** How long (ms) a cast, kill or other short event stays on the map. */
export const EVENT_WINDOW_MS = 3000;
/** How long (ms) a death marker takes to fade out. */
export const DEATH_FADE_MS = 4000;
/** How far back (ms) the optional movement trail reaches. */
export const TRAIL_MS = 2000;

/** A cast with no position cannot be drawn on the map; kills need both ends for a line. */
export function isDrawableOnMap(event: RoundEvent): boolean {
  if (event.type === "kill") return event.position !== null && event.victimPosition !== null;
  return event.position !== null;
}

/**
 * Indexes (into `round.events`, ascending by time) of the events that are on the map at `tMs`: the short ones from the
 * last `windowMs`, plus plants and defuses, which stay until the round ends. Events without a drawable position are
 * left out here and stay in the timeline model ({@link RoundIndex.events}).
 */
export function visibleMapEvents(
  round: RoundIndex,
  tMs: number,
  windowMs: number = EVENT_WINDOW_MS,
): readonly RoundEvent[] {
  const { events, eventTimes } = round;
  const out: RoundEvent[] = [];
  const first = firstIndexAtOrAfter(eventTimes, events.length, tMs - windowMs + 1e-6);
  const last = lastIndexAtOrBefore(eventTimes, events.length, tMs);
  for (let i = first; i <= last; i++) {
    const event = events[i]!;
    if (event.type === "plant" || event.type === "defuse") continue;
    if (isDrawableOnMap(event)) out.push(event);
  }
  for (const event of round.spikeEvents) {
    if (event.tMs <= tMs && isDrawableOnMap(event)) out.push(event);
  }
  return out;
}

/** Event times as distinct sorted values, for "previous / next event". */
export function distinctEventTimes(round: RoundIndex): number[] {
  const out: number[] = [];
  for (const t of round.eventTimes) if (out.length === 0 || out[out.length - 1] !== t) out.push(t);
  return out;
}

/** The time of the next event strictly after `tMs` (more than `epsilonMs` later), or null. */
export function nextEventTime(round: RoundIndex, tMs: number, epsilonMs = 1): number | null {
  const times = round.eventTimes;
  const i = lastIndexAtOrBefore(times, times.length, tMs + epsilonMs);
  return i + 1 < times.length ? times[i + 1]! : null;
}

/** The time of the previous event strictly before `tMs` (more than `epsilonMs` earlier), or null. */
export function previousEventTime(round: RoundIndex, tMs: number, epsilonMs = 1): number | null {
  const times = round.eventTimes;
  const i = firstIndexAtOrAfter(times, times.length, tMs - epsilonMs) - 1;
  return i >= 0 ? times[i]! : null;
}

function playerLabel(match: MatchTimeline, playerId: string | null): string {
  if (playerId === null) return "Unknown player";
  return getMatchIndex(match).playerById.get(playerId)?.name ?? playerId;
}

/** The agent name of a player, or the player's name when the agent is not known. */
export function agentNameOf(match: MatchTimeline, playerId: string | null): string {
  if (playerId === null) return "Unknown";
  const player = getMatchIndex(match).playerById.get(playerId);
  if (!player) return playerId;
  if (player.agent) {
    const known =
      (player.agent.id ? getAgentById(player.agent.id) : undefined) ?? getAgentByName(player.agent.name);
    return known?.name ?? player.agent.name;
  }
  return player.name;
}

/**
 * One line for an event, for tooltips and screen readers. Facts only: a cast is where the caster stood, a kill is who
 * killed whom, and nothing says why a round went the way it did.
 */
export function describeEvent(match: MatchTimeline, event: RoundEvent): string {
  switch (event.type) {
    case "ability_cast": {
      const caster = agentNameOf(match, event.playerId);
      const ability = event.ability?.name ?? event.ability?.slot ?? "ability";
      return event.position
        ? `${caster} ${ability} - cast from here`
        : `${caster} ${ability} - position unavailable`;
    }
    case "kill":
      return `${playerLabel(match, event.playerId)} (${agentNameOf(match, event.playerId)}) killed ${playerLabel(match, event.victimId)} (${agentNameOf(match, event.victimId)})`;
    case "plant":
      return event.site ? `Spike planted at ${event.site}` : "Spike planted";
    case "defuse":
      return "Spike defused";
  }
}

/** The short kind name of an event, for the timeline legend and aria labels. */
export function eventKindLabel(event: RoundEvent): string {
  switch (event.type) {
    case "ability_cast":
      return "Ability cast";
    case "kill":
      return "Kill";
    case "plant":
      return "Plant";
    case "defuse":
      return "Defuse";
  }
}
