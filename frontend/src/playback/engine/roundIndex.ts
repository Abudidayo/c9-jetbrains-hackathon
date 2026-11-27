import type { MatchTimeline, Player, Round, Team, Track } from "@/contract/match-timeline";
import { lastSampleAt } from "./sampling";
import type { RoundEvent, TrackIndex } from "./types";

/** A gap between samples longer than this many nominal intervals means the position is unknown there. */
const GAP_FACTOR = 2;

/** Everything playback needs about one round, worked out once: sorted tracks, deaths, sorted events, the end time. */
export interface RoundIndex {
  roundIndex: number;
  round: Round;
  /** Where the round ends on the clock: `duration_ms`, else the last sample or event time, else 0. */
  endMs: number;
  /** One entry per player that has samples or a death in this round. */
  tracks: ReadonlyMap<string, TrackIndex>;
  /** All events, sorted by time (stable: equal times keep their order in the file). */
  events: readonly RoundEvent[];
  /** `events[i].tMs`, for binary search. */
  eventTimes: readonly number[];
  /** Plants and defuses, which stay on the map until the round ends. */
  spikeEvents: readonly RoundEvent[];
}

export interface MatchIndex {
  match: MatchTimeline;
  players: readonly Player[];
  teams: readonly Team[];
  playerById: ReadonlyMap<string, Player>;
  /** The index of a round, built on first use and kept. */
  round(roundIndex: number): RoundIndex | null;
}

function nominalIntervalMs(sampleRateHz: number | null, t: readonly number[], length: number): number {
  if (sampleRateHz !== null && sampleRateHz > 0) return 1000 / sampleRateHz;
  if (length < 2) return Infinity;
  const diffs: number[] = [];
  for (let i = 1; i < length; i++) {
    const d = t[i]! - t[i - 1]!;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return Infinity;
  diffs.sort((a, b) => a - b);
  const mid = diffs.length >> 1;
  return diffs.length % 2 === 1 ? diffs[mid]! : (diffs[mid - 1]! + diffs[mid]!) / 2;
}

function isSorted(t: readonly number[], length: number): boolean {
  for (let i = 1; i < length; i++) if (t[i]! < t[i - 1]!) return false;
  return true;
}

/** Sorted, equal-length copies of a track's arrays, only made when the file is not already in order. */
function normaliseTrack(track: Track): {
  t: readonly number[];
  x: readonly number[];
  y: readonly number[];
  length: number;
} {
  const length = Math.min(track.t_ms.length, track.x.length, track.y.length);
  if (isSorted(track.t_ms, length)) return { t: track.t_ms, x: track.x, y: track.y, length };
  const order = Array.from({ length }, (_, i) => i).sort((a, b) => track.t_ms[a]! - track.t_ms[b]! || a - b);
  return {
    t: order.map((i) => track.t_ms[i]!),
    x: order.map((i) => track.x[i]!),
    y: order.map((i) => track.y[i]!),
    length,
  };
}

function toRoundEvent(event: Round["events"][number], index: number): RoundEvent {
  const base = {
    index,
    tMs: event.t_ms,
    playerId: event.player_id,
    victimId: null,
    position: event.position ?? null,
    victimPosition: null,
    ability: null,
    site: null,
  };
  switch (event.type) {
    case "ability_cast":
      return {
        ...base,
        type: "ability_cast",
        ability: { slot: event.ability.slot, name: event.ability.name },
      };
    case "kill":
      return {
        ...base,
        type: "kill",
        victimId: event.victim_id,
        victimPosition: event.victim_position ?? null,
      };
    case "plant":
      return { ...base, type: "plant", site: event.site };
    case "defuse":
      return { ...base, type: "defuse" };
  }
}

function buildRoundIndex(match: MatchTimeline, roundIndex: number): RoundIndex | null {
  const round = match.rounds[roundIndex];
  if (!round) return null;

  const events = round.events.map(toRoundEvent).sort((a, b) => a.tMs - b.tMs || a.index - b.index);
  const eventTimes = events.map((e) => e.tMs);

  // The first kill naming a player as the victim is their death.
  const deaths = new Map<string, RoundEvent>();
  for (const event of events) {
    if (event.type === "kill" && event.victimId !== null && !deaths.has(event.victimId)) {
      deaths.set(event.victimId, event);
    }
  }

  const tracks = new Map<string, TrackIndex>();
  let lastSampleMs = 0;
  const addTrack = (playerId: string, source: Track | null) => {
    const sorted = source ? normaliseTrack(source) : { t: [], x: [], y: [], length: 0 };
    const death = deaths.get(playerId) ?? null;
    const track: TrackIndex = {
      playerId,
      ...sorted,
      maxGapMs: GAP_FACTOR * nominalIntervalMs(round.sample_rate_hz, sorted.t, sorted.length),
      deathMs: death ? death.tMs : null,
      deathPosition: null,
    };
    if (death) track.deathPosition = death.victimPosition ?? lastSampleAt(track, death.tMs);
    if (sorted.length > 0) lastSampleMs = Math.max(lastSampleMs, sorted.t[sorted.length - 1]!);
    tracks.set(playerId, track);
  };
  for (const track of round.tracks) if (!tracks.has(track.player_id)) addTrack(track.player_id, track);
  for (const playerId of deaths.keys()) if (!tracks.has(playerId)) addTrack(playerId, null);

  const lastEventMs = eventTimes.length > 0 ? eventTimes[eventTimes.length - 1]! : 0;
  const endMs =
    round.duration_ms !== null ? Math.max(0, round.duration_ms) : Math.max(lastSampleMs, lastEventMs);

  return {
    roundIndex,
    round,
    endMs,
    tracks,
    events,
    eventTimes,
    spikeEvents: events.filter((e) => e.type === "plant" || e.type === "defuse"),
  };
}

const matchIndexes = new WeakMap<MatchTimeline, MatchIndex>();

/** The index of a match, built lazily per round and kept for as long as the match object lives. */
export function getMatchIndex(match: MatchTimeline): MatchIndex {
  const known = matchIndexes.get(match);
  if (known) return known;
  const rounds = new Map<number, RoundIndex | null>();
  const index: MatchIndex = {
    match,
    players: match.players,
    teams: match.teams,
    playerById: new Map(match.players.map((p) => [p.id, p])),
    round(roundIndex) {
      if (!rounds.has(roundIndex)) rounds.set(roundIndex, buildRoundIndex(match, roundIndex));
      return rounds.get(roundIndex) ?? null;
    },
  };
  matchIndexes.set(match, index);
  return index;
}

/** The index of one round (memoised), or null for an index outside the match. */
export function getRoundIndex(match: MatchTimeline, roundIndex: number): RoundIndex | null {
  return getMatchIndex(match).round(roundIndex);
}

/** The clock time at which the round ends, or 0 for no such round. */
export function getRoundEndMs(match: MatchTimeline | null, roundIndex: number): number {
  return match ? (getRoundIndex(match, roundIndex)?.endMs ?? 0) : 0;
}

/** Which side a team plays in a round: the attacking team attacks, the other defends. */
export function sideOfTeam(round: Round, teamId: string): "attacker" | "defender" {
  return teamId === round.attacking_team_id ? "attacker" : "defender";
}
