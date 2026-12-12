import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";

type Player = components["schemas"]["PlayerSample"];
type Ability = components["schemas"]["Ability"];
type Spike = components["schemas"]["Spike"];
export type Timeline = components["schemas"]["Timeline"];
type SpikeState =
  | { kind: "unknown" | "dropped" | "planted" | "defused" | "exploded" }
  | { kind: "carried"; playerId: string | null };

type Entry<T> = { time: number; value: T };
// `arrival` is where a move up to this time ends, and the last event time before it. Null means no move ends here.
type Arrival = { position: NonNullable<Player["position"]>; previousEventTime: number | null };
type PlayerEntry = Entry<Player> & { arrival: Arrival | null };
export type RoundFrame = { players: Player[]; spike: SpikeState };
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
      return { kind: "dropped" };
    case "player-completed-plantbomb":
      return { kind: "planted" };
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
  // A sample without a name takes the last name the game gave that player, as the slider's marks do.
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
  // An event identifies its players from that instant until each player's own observations begin: the killer and
  // victim of a kill, the player in a spike action and the caster of an ability. A cast also gives the caster's
  // remaining charges of that ability. One that doesn't give them makes a count from an earlier cast unknown.
  const beforeSamples = new Map<string, PlayerEntry[]>();
  function addParticipant(id: string, at: string, alive: false | null, cast?: Ability) {
    const time = timestampMicros(at);
    const firstSample = tracks.get(id)?.[0];
    if (firstSample && time >= firstSample.time) return;
    const player = roster.get(id);
    const teamId = player?.team_id || firstSample?.value.team_id;
    if (!teamId) return;
    const track = beforeSamples.get(id);
    const last = track?.at(-1)?.value;
    const dies = alive === false && last?.alive !== false;
    const listed = last?.abilities?.some(ability => ability.id === cast?.id);
    const reading = cast && (cast.charges !== null || listed) ? cast : null;
    if (last && !dies && !reading) return;
    const reason = firstSample ? "No record of this player yet in this round." : "No record of this player in this round.";
    const earlier: Player = last ?? { player_id: id, team_id: teamId, name: player?.name ?? firstSample?.value.name ?? null,
      at, alive: null, position: null, agent: null, abilities: null, previous_event_at: null,
      missing: { ...player?.missing, position: reason, agent: reason, abilities: reason, alive: reason, weapon: reason,
        previous_event_at: reason } };
    const value: Player = { ...earlier, at, missing: { ...earlier.missing } };
    if (dies) {
      value.alive = false;
      delete value.missing.alive;
    }
    if (reading) {
      // Only the cast ability's count is known. The player's other abilities stay unlisted until a sample gives them.
      const known = earlier.abilities ?? [];
      value.abilities = known.some(ability => ability.id === reading.id)
        ? known.map(ability => ability.id === reading.id ? reading : ability)
        : [...known, reading];
      delete value.missing.abilities;
    }
    const entry = { time, arrival: null, value };
    if (track) track.push(entry);
    else beforeSamples.set(id, [entry]);
  }

  const spikes: Entry<SpikeState>[] = [];
  let spike: SpikeState = { kind: "unknown" };
  for (const event of timeline.events ?? []) {
    if (event.kind === "kill") {
      addParticipant(event.killer_id, event.at, null);
      addParticipant(event.victim_id, event.at, false);
    } else if (event.kind === "cast") {
      const { ability_id, charges_left, missing } = event;
      addParticipant(event.player_id, event.at, null,
        { id: ability_id, charges: charges_left, missing: charges_left === null ? { charges: missing.charges_left } : {} });
    } else if (event.player_id) {
      addParticipant(event.player_id, event.at, null);
    }
    const change = event.kind === "spike" ? spikeChange(event) : undefined;
    if (change) spike = change;
    else if (event.kind === "kill" && spike.kind === "carried" && event.victim_id === spike.playerId) {
      spike = { kind: "dropped" };
    } else continue;
    spikes.push({ time: timestampMicros(event.at), value: spike });
  }
  for (const [id, earlier] of beforeSamples) {
    tracks.set(id, earlier.concat(tracks.get(id) ?? []));
  }
  return (at: string | number): RoundFrame => {
    const time = typeof at === "number" ? at : timestampMicros(at);
    const players: Player[] = [];
    for (const track of tracks.values()) {
      const next = indexAfter(track, time);
      if (next) players.push(interpolate(track[next - 1], track[next], time));
    }
    return { players, spike: spikes[indexAfter(spikes, time) - 1]?.value ?? emptyFrame.spike };
  };
}
