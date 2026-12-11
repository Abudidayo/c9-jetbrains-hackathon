import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";

type Player = components["schemas"]["PlayerSample"];
type Spike = components["schemas"]["Spike"];
export type Timeline = components["schemas"]["Timeline"];
type SpikeState =
  | { kind: "unknown" | "dropped" | "planted" | "defused" | "exploded" }
  | { kind: "carried"; playerId: string | null };

type Entry<T> = { time: number; value: T };
type PlayerEntry = Entry<Player> & { previousEventTime: number | null };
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
  const next = to?.value;
  if (time === from.time || !current.position || !current.alive || !to || !next?.position || !next.alive) return current;
  if (current.position.x === next.position.x && current.position.y === next.position.y) return current;
  const start = Math.max(from.time, to.previousEventTime ?? from.time);
  if (time <= start) return current;
  const fraction = (time - start) / (to.time - start);
  return { ...current, position: {
    x: current.position.x + (next.position.x - current.position.x) * fraction,
    y: current.position.y + (next.position.y - current.position.y) * fraction,
  } };
}

/** Index one round once. The service delivers changes in chronological order. */
export function indexRound(timeline: Timeline) {
  const tracks = new Map<string, PlayerEntry[]>();
  for (const sample of timeline.players ?? []) {
    const track = tracks.get(sample.player_id) ?? [];
    if (!track.length) tracks.set(sample.player_id, track);
    const entry = {
      time: timestampMicros(sample.at),
      previousEventTime: sample.previous_event_at === null ? null : timestampMicros(sample.previous_event_at),
      value: sample,
    };
    // The last sample holds the player's state after all changes at this time.
    if (track.at(-1)?.time === entry.time) track[track.length - 1] = entry;
    else track.push(entry);
  }
  const spikes: Entry<SpikeState>[] = [];
  let spike: SpikeState = { kind: "unknown" };
  for (const event of timeline.events ?? []) {
    const change = event.kind === "spike" ? spikeChange(event) : undefined;
    if (change) spike = change;
    else if (event.kind === "kill" && spike.kind === "carried" && event.victim_id === spike.playerId) {
      spike = { kind: "dropped" };
    } else continue;
    spikes.push({ time: timestampMicros(event.at), value: spike });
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
