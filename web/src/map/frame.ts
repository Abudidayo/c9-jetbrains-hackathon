import type { components } from "../api/schema";

type Player = components["schemas"]["PlayerSample"];
type Spike = components["schemas"]["Spike"];
export type Timeline = components["schemas"]["Timeline"];
type SpikeState =
  | { kind: "unknown" | "dropped" | "planted" | "defused" | "exploded" }
  | { kind: "carried"; playerId: string | null };

type Entry<T> = { time: number; value: T };

// The service's ISO timestamps can include microseconds and different UTC offsets.
function instant(at: string) {
  const fraction = /\.(\d+)/.exec(at)?.[1] ?? "";
  return Date.parse(at) * 1000 + Number(fraction.padEnd(6, "0").slice(3, 6));
}

function latest<T>(entries: Entry<T>[], time: number): T | undefined {
  let start = 0;
  let end = entries.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (entries[middle].time <= time) start = middle + 1;
    else end = middle;
  }
  return entries[start - 1]?.value;
}

function spikeChange(event: Spike): SpikeState | undefined {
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

/** Index one round once. The service delivers changes in chronological order. */
export function indexRound(timeline: Timeline) {
  const tracks = new Map<string, Entry<Player>[]>();
  for (const sample of timeline.players ?? []) {
    const track = tracks.get(sample.player_id) ?? [];
    if (!track.length) tracks.set(sample.player_id, track);
    track.push({ time: instant(sample.at), value: sample });
  }
  const spikes: Entry<SpikeState>[] = [];
  let spike: SpikeState = { kind: "unknown" };
  for (const event of timeline.events ?? []) {
    const change = event.kind === "spike" ? spikeChange(event) : undefined;
    if (change) spike = change;
    else if (event.kind === "kill" && spike.kind === "carried" && event.victim_id === spike.playerId) {
      spike = { kind: "dropped" };
    } else continue;
    spikes.push({ time: instant(event.at), value: spike });
  }
  return (at: string) => {
    const time = instant(at);
    const players: Player[] = [];
    for (const track of tracks.values()) {
      const sample = latest(track, time);
      if (sample) players.push(sample);
    }
    return { players, spike: latest(spikes, time) ?? { kind: "unknown" as const } };
  };
}
