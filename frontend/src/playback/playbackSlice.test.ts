import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sample from "@fixtures/match-timeline.sample.json";
import type { MatchTimeline } from "@/contract/match-timeline";
import { useAppStore } from "@/store";
import { playbackClock } from "./clock/playbackClock";
import { matchWith, track } from "./testing/syntheticMatch";

const fixture = sample as unknown as MatchTimeline;
const state = () => useAppStore.getState();

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  playbackClock.pause();
  useAppStore.setState(useAppStore.getInitialState(), true);
  state().setMatch(fixture);
});

describe("seek", () => {
  it("is the one entry point: it sets round index and time together", () => {
    state().seek(1, 12_345);
    expect(state()).toMatchObject({ roundIndex: 1, tMs: 12_345, playing: false });
    expect(playbackClock.getTime()).toBe(12_345);
  });

  it("clamps the round index and the time, and survives NaN and fractions", () => {
    state().seek(99, 1e9);
    expect(state()).toMatchObject({ roundIndex: 2, tMs: 61_000 }); // round 3 lasts 61 s
    state().seek(-4, -10);
    expect(state()).toMatchObject({ roundIndex: 0, tMs: 0 });
    state().seek(Number.NaN, Number.NaN);
    expect(state()).toMatchObject({ roundIndex: 0, tMs: 0 });
    state().seek(1.9, 5);
    expect(state().roundIndex).toBe(1);
  });

  it("keeps playing by default, pauses or plays per the option, and always pauses at the very end", () => {
    state().seek(0, 1000, { play: true });
    expect(state().playing).toBe(true);
    state().seek(0, 2000);
    expect(state().playing).toBe(true);
    state().seek(0, 3000, { play: false });
    expect(state().playing).toBe(false);
    state().seek(0, 3000);
    expect(state().playing).toBe(false);
    state().seek(0, 1000, { play: true });
    state().seek(0, 88_000);
    expect(state().playing).toBe(false);
  });

  it("does nothing without a match", () => {
    useAppStore.setState(useAppStore.getInitialState(), true);
    state().seek(2, 500);
    expect(state()).toMatchObject({ roundIndex: 0, tMs: 0 });
  });
});

describe("rounds", () => {
  it("switching round resets the time to 0 and moves the clock's end", () => {
    state().seek(0, 40_000);
    state().goToRound(1);
    expect(state()).toMatchObject({ roundIndex: 1, tMs: 0 });
    expect(playbackClock.getEnd()).toBe(96_000);
    state().goToRound(7);
    expect(state().roundIndex).toBe(2);
  });

  it("uses the index, so repeated or skipped round numbers are fine", () => {
    const odd = {
      ...fixture,
      rounds: [
        fixture.rounds[0]!,
        { ...fixture.rounds[1]!, number: 1 },
        { ...fixture.rounds[2]!, number: 9 },
      ],
    };
    state().setMatch(odd);
    state().goToRound(1);
    expect(state().roundIndex).toBe(1);
    state().goToRound(2);
    expect(state().roundIndex).toBe(2);
  });

  it("loading another match resets to the start of round 1, paused, and keeps the settings", () => {
    state().setSpeed(4);
    state().setPlaybackToggle("showTrails", true);
    state().seek(2, 5000, { play: true });
    state().setMatch({ ...fixture });
    expect(state()).toMatchObject({ roundIndex: 0, tMs: 0, playing: false, speed: 4, showTrails: true });
    state().clearMatch();
    expect(state()).toMatchObject({ roundIndex: 0, tMs: 0, playing: false });
  });

  it("a match with zero rounds is harmless", () => {
    state().setMatch({ ...fixture, rounds: [] });
    state().seek(0, 100);
    state().play();
    state().step(1000);
    expect(state()).toMatchObject({ roundIndex: 0, tMs: 0, playing: false });
  });

  it("a round with null duration ends at its last sample", () => {
    state().setMatch(
      matchWith({
        duration_ms: null,
        tracks: [
          track("p_x1", [
            [0, 0, 0],
            [3000, 1, 1],
          ]),
        ],
      }),
    );
    state().seek(0, 99_999);
    expect(state().tMs).toBe(3000);
  });
});

describe("transport", () => {
  it("step moves by the delta and clamps", () => {
    state().seek(0, 500);
    state().step(1000);
    expect(state().tMs).toBe(1500);
    state().step(-5000);
    expect(state().tMs).toBe(0);
    state().step(1e9);
    expect(state().tMs).toBe(88_000);
  });

  it("play at the end replays from the start; toggle works", () => {
    state().seek(0, 88_000);
    state().play();
    expect(state()).toMatchObject({ playing: true, tMs: 0 });
    state().togglePlay();
    expect(state().playing).toBe(false);
  });

  it("only offers the known speeds", () => {
    state().setSpeed(2);
    expect(state().speed).toBe(2);
    expect(playbackClock.getSpeed()).toBe(2);
    state().setSpeed(3);
    expect(state().speed).toBe(2);
  });

  describe("at the end of a round (rAF mocked)", () => {
    let pending: ((t: number) => void) | null = null;
    beforeEach(() => {
      pending = null;
      vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => {
        pending = cb;
        return 1;
      });
      vi.stubGlobal("cancelAnimationFrame", () => {
        pending = null;
      });
    });
    const frame = (t: number) => {
      const cb = pending;
      pending = null;
      cb?.(t);
    };
    const runToEnd = () => {
      state().seek(0, 87_800, { play: false });
      state().play();
      frame(0);
      frame(250);
    };

    it("pauses and stays on the round (auto-advance off)", () => {
      runToEnd();
      expect(state()).toMatchObject({ roundIndex: 0, playing: false, tMs: 88_000 });
    });

    it("goes on to the next round when auto-advance is on", () => {
      state().setAutoAdvance(true);
      runToEnd();
      expect(state()).toMatchObject({ roundIndex: 1, playing: true, tMs: 0 });
    });

    it("does not advance past the last round", () => {
      state().setAutoAdvance(true);
      state().seek(2, 60_800, { play: false });
      state().play();
      frame(0);
      frame(300);
      expect(state()).toMatchObject({ roundIndex: 2, playing: false });
    });
  });

  it("team visibility toggles", () => {
    state().setTeamVisible("team_alpha", false);
    expect(state().hiddenTeamIds).toEqual(["team_alpha"]);
    state().setTeamVisible("team_alpha", true);
    expect(state().hiddenTeamIds).toEqual([]);
  });
});
