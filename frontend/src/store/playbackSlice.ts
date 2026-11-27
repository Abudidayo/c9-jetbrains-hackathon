import type { StateCreator } from "zustand";
import { getRoundEndMs } from "@/playback/engine/roundIndex";
import { playbackClock } from "@/playback/clock/playbackClock";
import type { AppState } from "./index";

/** The playback rates the strip offers. */
export const PLAYBACK_SPEEDS = [0.5, 1, 2, 4] as const;

/** What the map shows besides the player dots. */
export type PlaybackLayerToggle = "showCasts" | "showKills" | "showSpike" | "showPlayerLabels" | "showTrails";

export interface SeekOptions {
  /**
   * What happens to playback: `true` plays from the new moment, `false` pauses there, and leaving it out keeps it as
   * it is (a running playback keeps running, a paused one stays paused). Seeking to the very end always pauses.
   */
  play?: boolean;
}

export interface PlaybackSlice {
  /** Index into `match.rounds` of the round on screen. Round numbers may repeat or skip; the index never does. */
  roundIndex: number;
  /**
   * Milliseconds from the round's barrier drop. While playing this is a throttled copy (about 12 Hz) of the clock for
   * the UI; read `playbackClock.getTime()` for the exact time. Always exact when paused.
   */
  tMs: number;
  playing: boolean;
  /** Playback rate multiplier, one of {@link PLAYBACK_SPEEDS}; 1 = real time. */
  speed: number;
  /** Go on to the next round by itself when one ends (default off: the strip offers "Next round" instead). */
  autoAdvance: boolean;
  showCasts: boolean;
  showKills: boolean;
  showSpike: boolean;
  showPlayerLabels: boolean;
  /** A short movement trail behind each player (default off). */
  showTrails: boolean;
  /** Teams whose players are hidden on the map. */
  hiddenTeamIds: readonly string[];

  /**
   * THE entry point to "jump to this moment": other tickets call `seek(roundIndex, tMs)`. Both are clamped (a round
   * index outside the match goes to the nearest round, a time outside the round to 0 or the end; NaN becomes 0).
   * With no match loaded it does nothing.
   */
  seek: (roundIndex: number, tMs: number, options?: SeekOptions) => void;
  /** Move the time of the current round by `deltaMs` (negative goes back), clamped to the round. */
  step: (deltaMs: number) => void;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  setSpeed: (speed: number) => void;
  /** Go to the start of another round (clamped), keeping play / pause as it is. */
  goToRound: (roundIndex: number) => void;
  setAutoAdvance: (on: boolean) => void;
  setPlaybackToggle: (toggle: PlaybackLayerToggle, on: boolean) => void;
  setTeamVisible: (teamId: string, visible: boolean) => void;
  /** Back to round 1, t = 0, paused (the settings - speed, toggles - stay). */
  resetPlayback: () => void;
}

const clampIndex = (roundIndex: number, roundCount: number): number => {
  if (!Number.isFinite(roundIndex)) return 0;
  return Math.min(Math.max(Math.trunc(roundIndex), 0), Math.max(roundCount - 1, 0));
};

export const createPlaybackSlice: StateCreator<AppState, [], [], PlaybackSlice> = (set, get, api) => {
  // The clock tells the store what it needs: a throttled time while playing, and that the round ended.
  playbackClock.configure({
    onUiTime: (tMs) => {
      if (get().tMs !== tMs) set({ tMs });
    },
    onEnded: () => {
      const state = get();
      set({ playing: false, tMs: playbackClock.getTime() });
      const last = (state.match?.rounds.length ?? 0) - 1;
      if (state.autoAdvance && state.roundIndex < last) state.seek(state.roundIndex + 1, 0, { play: true });
    },
  });

  // A different match (or none) resets playback to the start of its first round.
  api.subscribe((state, previous) => {
    if (state.match === previous.match) return;
    state.resetPlayback();
  });

  /** Puts the clock and the store on a round and time, and plays or pauses. */
  const moveTo = (roundIndex: number, tMs: number, play: boolean) => {
    const end = getRoundEndMs(get().match, roundIndex);
    playbackClock.setEnd(end);
    const time = playbackClock.seek(tMs);
    const playing = play && time < end;
    if (playing) playbackClock.play();
    else playbackClock.pause();
    set({ roundIndex, tMs: time, playing });
  };

  return {
    roundIndex: 0,
    tMs: 0,
    playing: false,
    speed: 1,
    autoAdvance: false,
    showCasts: true,
    showKills: true,
    showSpike: true,
    showPlayerLabels: false,
    showTrails: false,
    hiddenTeamIds: [],

    seek: (roundIndex, tMs, options) => {
      const { match, playing } = get();
      if (!match || match.rounds.length === 0) return;
      moveTo(clampIndex(roundIndex, match.rounds.length), tMs, options?.play ?? playing);
    },
    step: (deltaMs) => {
      const { match, roundIndex, playing } = get();
      if (!match || match.rounds.length === 0 || !Number.isFinite(deltaMs)) return;
      moveTo(roundIndex, playbackClock.getTime() + deltaMs, playing);
    },
    play: () => {
      const { match, roundIndex } = get();
      if (!match || match.rounds.length === 0) return;
      const end = getRoundEndMs(match, roundIndex);
      // Pressing play at the end of a round plays it again from the start.
      moveTo(roundIndex, playbackClock.getTime() >= end ? 0 : playbackClock.getTime(), true);
    },
    pause: () => {
      playbackClock.pause();
      set({ playing: false, tMs: playbackClock.getTime() });
    },
    togglePlay: () => {
      if (get().playing) get().pause();
      else get().play();
    },
    setSpeed: (speed) => {
      if (!PLAYBACK_SPEEDS.some((s) => s === speed)) return;
      playbackClock.setSpeed(speed);
      set({ speed });
    },
    goToRound: (roundIndex) => get().seek(roundIndex, 0),
    setAutoAdvance: (autoAdvance) => set({ autoAdvance }),
    setPlaybackToggle: (toggle, on) => set({ [toggle]: on }),
    setTeamVisible: (teamId, visible) =>
      set((state) => {
        const hidden = state.hiddenTeamIds.filter((id) => id !== teamId);
        return { hiddenTeamIds: visible ? hidden : [...hidden, teamId] };
      }),
    resetPlayback: () => {
      playbackClock.setSpeed(get().speed);
      moveTo(0, 0, false);
    },
  };
};
