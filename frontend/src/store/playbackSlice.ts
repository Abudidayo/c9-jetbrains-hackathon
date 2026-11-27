import type { StateCreator } from "zustand";
import type { AppState } from "./index";

export interface PlaybackSlice {
  /** Round number as in `MatchTimeline.rounds[].number` (1-based). */
  round: number;
  /** Milliseconds from the round's barrier drop. */
  tMs: number;
  playing: boolean;
  /** Playback rate multiplier, 1 = real time. */
  speed: number;
  setRound: (round: number) => void;
  setTMs: (tMs: number) => void;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: number) => void;
}

export const createPlaybackSlice: StateCreator<AppState, [], [], PlaybackSlice> = (set) => ({
  round: 1,
  tMs: 0,
  playing: false,
  speed: 1,
  setRound: (round) => set({ round }),
  setTMs: (tMs) => set({ tMs }),
  setPlaying: (playing) => set({ playing }),
  setSpeed: (speed) => set({ speed }),
});
