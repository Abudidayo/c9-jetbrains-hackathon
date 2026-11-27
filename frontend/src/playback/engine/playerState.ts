import type { RoundIndex } from "./roundIndex";
import { sampleTrack } from "./sampling";
import type { PlayerState, TrackIndex } from "./types";

const NOT_TRACKED = (playerId: string): PlayerState => ({
  playerId,
  status: "not_tracked",
  position: null,
  lastKnown: null,
  diedAtMs: null,
});

/** The state of one player in one round at `tMs`. See {@link PlayerState} for what each status means. */
export function playerStateAt(round: RoundIndex, playerId: string, tMs: number): PlayerState {
  const track = round.tracks.get(playerId);
  if (!track) return NOT_TRACKED(playerId);
  return trackStateAt(track, tMs);
}

export function trackStateAt(track: TrackIndex, tMs: number): PlayerState {
  const { playerId } = track;
  if (track.deathMs !== null && tMs >= track.deathMs) {
    return {
      playerId,
      status: "dead",
      position: track.deathPosition,
      lastKnown: null,
      diedAtMs: track.deathMs,
    };
  }
  if (track.length === 0) return NOT_TRACKED(playerId);
  const sample = sampleTrack(track, tMs);
  switch (sample.kind) {
    case "position":
      return { playerId, status: "alive", position: sample.point, lastKnown: null, diedAtMs: null };
    case "before":
      return { playerId, status: "unknown", position: null, lastKnown: null, diedAtMs: null };
    case "gap":
    case "ended":
      return { playerId, status: "unknown", position: null, lastKnown: sample.lastKnown, diedAtMs: null };
  }
}

/** The state of every player of the match at `tMs`, in roster order. */
export function allPlayerStatesAt(
  round: RoundIndex,
  playerIds: readonly string[],
  tMs: number,
): PlayerState[] {
  return playerIds.map((id) => playerStateAt(round, id, tMs));
}
