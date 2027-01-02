import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";
import { facingTrack, placeOn, planStretches, speedAt, spotIndex, TRAIL_SECONDS, TRAIL_SPOTS } from "./movement";
import type { Movement, Spot } from "./movement";

type Player = components["schemas"]["PlayerSample"];
type Spike = components["schemas"]["Spike"];
export type TeamAlive = components["schemas"]["TeamAlive"];
export type StarUses = components["schemas"]["StarUses"];
export type Timeline = components["schemas"]["Timeline"];
type Point = NonNullable<Player["position"]>;
type SpikeState =
  | { kind: "unknown" | "defused" | "exploded" }
  | { kind: "dropped"; actorPosition?: Point }
  | { kind: "planted"; actorPosition?: Point; site: string | null; siteReason?: string }
  | { kind: "carried"; playerId: string | null };

type Entry<T> = { time: number; value: T };
// `arrival` is where a move up to this time ends, and the last event time before it. Null means no move ends here.
type Arrival = { position: NonNullable<Player["position"]>; previousEventTime: number | null };
type PlayerEntry = Entry<Player> & { arrival: Arrival | null };

/** How a player is moving at the frame's time, as the frame's movement style shows it. */
export interface PlayerMotion {
  /** Smooth: the way the player faces, in the game's radians, or null before they first move. */
  heading: number | null;
  /** Smooth: centimetres a second. */
  speed: number;
  /** Smooth: the way between the two recorded places around now is unknown. */
  uncertain: boolean;
  /** Recorded spots and Routes: seconds since the place shown was recorded. Null when its time is not exact. */
  since: number | null;
  /** Recorded spots: the last few places before the one shown. Routes: every place before it this round. Oldest
   *  first, each with when it was first recorded and the seconds since the player left it. */
  trail: TrailSpot[];
}
export interface TrailSpot {
  position: Point;
  /** Microseconds, when the place was first recorded. Each of a player's places has its own. */
  time: number;
  /** Seconds since the player left it, or null when the time they reached the next place is not exact. */
  age: number | null;
}
export type RoundFrame = {
  players: Player[];
  spike: SpikeState;
  /** The movement style the frame was worked out for. Without one, Smooth. */
  movement?: Movement;
  motion?: ReadonlyMap<string, PlayerMotion>;
  /** How many of each team's players are alive at the frame's time, by team ID, as the service counted them. */
  alive: ReadonlyMap<string, TeamAlive>;
  /** What each player with Astra's stars has done with them by the frame's time, by player ID, as the service counted. */
  stars?: ReadonlyMap<string, StarUses>;
};
export const emptyFrame: RoundFrame = { players: [], spike: { kind: "unknown" }, alive: new Map() };

function indexAfter<T>(entries: Entry<T>[], time: number) {
  let start = 0;
  let end = entries.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (entries[middle].time <= time) start = middle + 1;
    else end = middle;
  }
  return start;
}

export function spikeChange(event: Spike): SpikeState | undefined {
  switch (event.action.toLowerCase()) {
    case "player-started-plantbomb":
    case "player-completed-pickupbomb":
    case "player-pickedup-bomb":
    case "player-pickedup-item": // A spike event only ever names the spike as its item.
      return { kind: "carried", playerId: event.player_id };
    case "player-completed-dropbomb":
    case "player-dropped-bomb":
    case "player-dropped-item":
      return event.actor_position ? { kind: "dropped", actorPosition: event.actor_position } : { kind: "dropped" };
    case "player-completed-plantbomb":
      return {
        kind: "planted", actorPosition: event.actor_position ?? undefined,
        site: event.site ?? null, siteReason: event.missing.site,
      };
    case "player-completed-defusebomb":
      return { kind: "defused" };
    case "player-completed-explodebomb":
      return { kind: "exploded" };
  }
}

/** What the game's list of rounds says about when a round's barriers dropped. */
type RoundTimes = { started_at?: string | null; clock?: { barriers_drop?: number | null } | null };

/** When the barriers dropped, in microseconds, or null when the record doesn't say. */
export function dropTime(round: RoundTimes | null | undefined) {
  const drop = round?.clock?.barriers_drop;
  return round?.started_at && typeof drop === "number" ? timestampMicros(round.started_at) + Math.round(drop * 1_000_000) : null;
}

/**
 * Index one round once. The service delivers changes in chronological order. `drop` is when the barriers dropped, from
 * `dropTime`.
 */
export function indexRound(timeline: Timeline, drop: number | null = null) {
  const roster = new Map(timeline.roster?.map(player => [player.player_id, player]));
  // A sample without a name takes the last name the game gave that player.
  function named(sample: Player): Player {
    const name = !sample.name?.trim() && roster.get(sample.player_id)?.name;
    if (!name) return sample;
    const missing = { ...sample.missing };
    delete missing.name;
    return { ...sample, name, missing };
  }
  const tracks = new Map<string, PlayerEntry[]>();
  for (const sample of timeline.players ?? []) {
    const track = tracks.get(sample.player_id) ?? [];
    if (!track.length) tracks.set(sample.player_id, track);
    const time = timestampMicros(sample.at);
    const previousEventTime = sample.previous_event_at === null ? null : timestampMicros(sample.previous_event_at);
    const last = track.at(-1);
    const sameTime = last?.time === time ? last : undefined;
    // A living player moves to the last place recorded for them at this time. They still do when they also die at this
    // time, or when Replay then places an event here that happened at another time.
    const arrival = sample.alive && sample.position && previousEventTime !== time
      ? { position: sample.position, previousEventTime } : sameTime?.arrival ?? null;
    const entry = { time, arrival, value: named(sample) };
    // The last sample holds the player's state after all changes at this time.
    if (sameTime) track[track.length - 1] = entry;
    else track.push(entry);
  }
  // A kill names its killer and a spike action its player. They are shown from then until their own samples begin.
  const participants = new Map<string, PlayerEntry>();
  function addParticipant(id: string, at: string) {
    const time = timestampMicros(at);
    const firstSample = tracks.get(id)?.[0];
    const player = roster.get(id);
    if (!player?.team_id || participants.has(id) || (firstSample && time >= firstSample.time)) return;
    const reason = firstSample ? "No record of this player yet in this round." : "No record of this player in this round.";
    participants.set(id, { time, arrival: null, value: {
      player_id: id, team_id: player.team_id, name: player.name, at, alive: null, position: null, agent: null,
      weapon: null, abilities: null, previous_event_at: null,
      missing: { ...player.missing, position: reason, agent: reason, abilities: reason, alive: reason, weapon: reason,
        previous_event_at: reason },
    } });
  }

  const spikes: Entry<SpikeState>[] = [];
  let spike: SpikeState = { kind: "unknown" };
  for (const event of timeline.events ?? []) {
    const participant = event.kind === "kill" ? event.killer_id : event.kind === "spike" ? event.player_id : null;
    if (participant) addParticipant(participant, event.at);
    const change = event.kind === "spike" ? spikeChange(event) : undefined;
    if (change) spike = change;
    else if (event.kind === "kill" && spike.kind === "carried" && event.victim_id === spike.playerId) {
      spike = { kind: "dropped" };
    } else continue;
    spikes.push({ time: timestampMicros(event.at), value: spike });
  }
  for (const [id, entry] of participants) tracks.set(id, [entry, ...tracks.get(id) ?? []]);
  // The service counts who is alive (scouter/alive.py). Each team's count holds until that team's next entry.
  const aliveByTeam = new Map<string, Entry<TeamAlive>[]>();
  for (const count of timeline.alive ?? []) {
    const entries = aliveByTeam.get(count.team_id) ?? [];
    if (!entries.length) aliveByTeam.set(count.team_id, entries);
    entries.push({ time: timestampMicros(count.at), value: count });
  }
  // The service counts star uses too (scouter/stars.py). Each player's entry holds until their next one.
  const starsByPlayer = new Map<string, Entry<StarUses>[]>();
  for (const uses of timeline.star_uses ?? []) {
    const entries = starsByPlayer.get(uses.player_id) ?? [];
    if (!entries.length) starsByPlayer.set(uses.player_id, entries);
    entries.push({ time: timestampMicros(uses.at), value: uses });
  }
  const paths = new Map([...tracks].map(([id, track]) => [id, pathOf(track, drop)]));
  return (at: string | number, movement: Movement = "smooth"): RoundFrame => {
    const time = typeof at === "number" ? at : timestampMicros(at);
    const players: Player[] = [];
    const motion = new Map<string, PlayerMotion>();
    // Seconds since a recorded place, only when the time it was recorded is exact.
    const age = (spot: Spot) => spot.exact ? (time - spot.time) / 1_000_000 : null;
    for (const [id, track] of tracks) {
      const next = indexAfter(track, time);
      if (!next) continue;
      const current = track[next - 1].value;
      const path = paths.get(id)!;
      const spots = movement === "smooth" ? path.smooth : path.spots;
      const index = current.position ? spotIndex(spots, time) : -1;
      if (index < 0) {
        players.push(current);
        continue;
      }
      const spot = spots[index];
      if (movement === "smooth") {
        const stretch = path.stretches[index];
        const seconds = (time - spot.time) / 1_000_000;
        players.push(stretch && seconds > 0 ? { ...current, position: placeOn(stretch, seconds) } : current);
        motion.set(id, { heading: path.facing()(time), speed: stretch ? speedAt(stretch, seconds) : 0,
          uncertain: Boolean(stretch?.uncertain), since: null, trail: [] });
      } else {
        // Only recorded places: the player stays on the last one until the next is recorded.
        players.push(current);
        // A revival is recorded at the place of death again. It is one place on the trail, so look a little further back.
        const first = movement === "recorded" ? Math.max(0, index - 2 * TRAIL_SPOTS) : 0;
        const trail = spots.slice(first, index).flatMap((earlier, offset): TrailSpot[] => {
          const left = spots[first + offset + 1];
          return samePlace(earlier.position, left.position) ? []
            : [{ position: earlier.position, time: earlier.time, age: age(left) }];
        });
        motion.set(id, { heading: null, speed: 0, uncertain: false, since: age(spot),
          trail: movement === "recorded" ? recent(trail).slice(-TRAIL_SPOTS) : trail });
      }
    }
    const alive = new Map<string, TeamAlive>();
    for (const [team, entries] of aliveByTeam) {
      const count = entries[indexAfter(entries, time) - 1];
      if (count) alive.set(team, count.value);
    }
    const stars = new Map<string, StarUses>();
    for (const [player, entries] of starsByPlayer) {
      const uses = entries[indexAfter(entries, time) - 1];
      if (uses) stars.set(player, uses.value);
    }
    return { players, movement, motion, alive, stars,
      spike: spikes[indexAfter(spikes, time) - 1]?.value ?? emptyFrame.spike };
  };
}

/**
 * Recorded spots: the trail places left less than `TRAIL_SECONDS` ago. A place with no age goes with the first later
 * one that is too old, since the player left it before that.
 */
function recent(trail: TrailSpot[]) {
  const tooOld = ({ age }: TrailSpot) => age !== null && age >= TRAIL_SECONDS;
  let start = trail.length;
  while (start > 0 && !tooOld(trail[start - 1])) start--;
  return trail.slice(start);
}

const samePlace = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

type TrackSpot = Spot & { entry: number };

/**
 * The match data reports every player as the barriers drop, and Replay keeps no sample of one who hadn't moved by then.
 * So Smooth holds each player at their last recorded place until the drop, and moves them on from there.
 */
function heldUntilDrop(spots: TrackSpot[], track: PlayerEntry[], drop: number | null) {
  if (drop === null) return spots;
  const index = spotIndex(spots, drop);
  const last = spots[index];
  if (!last || last.time === drop || index === spots.length - 1) return spots;
  const held = { ...last, time: drop, entry: indexAfter(track, drop) - 1, exact: true };
  return [...spots.slice(0, index + 1), held, ...spots.slice(index + 1)];
}

/** The places recorded for one player, the ways between them, and (worked out when first asked) their facing. */
function pathOf(track: PlayerEntry[], drop: number | null) {
  const spots: TrackSpot[] = [];
  for (const [entry, { time, value, arrival }] of track.entries()) {
    const position = value.position;
    const last = spots.at(-1);
    const before = track[entry - 1]?.value;
    // A player revived, or known alive again with a place, moves on from this record, even at the same place.
    const resumes = value.alive === true && before !== undefined && !(before.alive === true && before.position);
    // Otherwise a sample carries the last recorded place, so the same place again is not a new record of it.
    if (!position || (last && samePlace(last.position, position) && !resumes)) continue;
    spots.push({ time, position, entry, moves: false,
      exact: Boolean(arrival && samePlace(arrival.position, position)) });
  }
  const smooth = heldUntilDrop(spots, track, drop);
  for (const [index, spot] of smooth.entries()) {
    const next = smooth[index + 1];
    if (!next) break;
    // Only a player alive at every record from here to the next moves on, and only to a place where it's known
    // whether they were alive.
    spot.moves = track[next.entry].value.alive !== null
      && track.slice(spot.entry, next.entry).every(({ value }) => value.alive === true && value.position);
  }
  const stretches = planStretches(smooth);
  let facing: ReturnType<typeof facingTrack> | undefined;
  return { spots, smooth, stretches, facing: () => facing ??= facingTrack(smooth, stretches) };
}
