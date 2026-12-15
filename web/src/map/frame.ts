import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";

type Player = components["schemas"]["PlayerSample"];
type Spike = components["schemas"]["Spike"];
export type Timeline = components["schemas"]["Timeline"];
type Point = NonNullable<Player["position"]>;
type SpikeState =
  | { kind: "unknown" | "defused" | "exploded" }
  | { kind: "planted" | "dropped"; actorPosition?: Point }
  | { kind: "carried"; playerId: string | null };

type Entry<T> = { time: number; value: T };
// `arrival` is where a move up to this time ends, and the last event time before it. Null means no move ends here.
type Arrival = { position: NonNullable<Player["position"]>; previousEventTime: number | null };
type PlayerEntry = Entry<Player> & { arrival: Arrival | null };
export type RoundFrame = { players: Player[]; spike: SpikeState; movingTo?: Map<string, Point> };
export const emptyFrame: RoundFrame = { players: [], spike: { kind: "unknown" } };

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
      return { kind: "carried", playerId: event.player_id };
    case "player-completed-dropbomb":
    case "player-dropped-bomb":
      return event.actor_position ? { kind: "dropped", actorPosition: event.actor_position } : { kind: "dropped" };
    case "player-completed-plantbomb":
      return event.actor_position ? { kind: "planted", actorPosition: event.actor_position } : { kind: "planted" };
    case "player-completed-defusebomb":
      return { kind: "defused" };
    case "player-completed-explodebomb":
      return { kind: "exploded" };
  }
}

function interpolate(from: PlayerEntry, to: PlayerEntry | undefined, time: number): Player {
  const current = from.value;
  if (time === from.time || !current.position || !current.alive || !to?.arrival) return current;
  const { position, previousEventTime } = to.arrival;
  if (current.position.x === position.x && current.position.y === position.y) return current;
  const start = Math.max(from.time, previousEventTime ?? from.time);
  if (time <= start) return current;
  const fraction = (time - start) / (to.time - start);
  return { ...current, position: {
    x: current.position.x + (position.x - current.position.x) * fraction,
    y: current.position.y + (position.y - current.position.y) * fraction,
  } };
}

/** Index one round once. The service delivers changes in chronological order. */
export function indexRound(timeline: Timeline) {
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
  return (at: string | number): RoundFrame => {
    const time = typeof at === "number" ? at : timestampMicros(at);
    const players: Player[] = [];
    const movingTo = new Map<string, Point>();
    for (const track of tracks.values()) {
      const next = indexAfter(track, time);
      if (!next) continue;
      const current = track[next - 1];
      const player = interpolate(current, track[next], time);
      players.push(player);
      // Only an active interpolation has a travel direction. Never carry it into a pause or death.
      const destination = track[next]?.arrival?.position;
      if (player !== current.value && destination) movingTo.set(player.player_id, destination);
    }
    return { players, movingTo, spike: spikes[indexAfter(spikes, time) - 1]?.value ?? emptyFrame.spike };
  };
}
