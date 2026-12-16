import { describe, expect, it } from "vitest";
import type { components } from "../api/schema";
import { clockWords, timeLeftLabel } from "./roundClock";

type Stretch = components["schemas"]["ClockStretch"];

// An invented round: the barriers drop 30 seconds in, the spike is planted at 1:10, and it detonates at 1:55.
const stretch = (shows: Stretch["shows"], starts: number, zero_at: number | null, unknown: string | null = null): Stretch =>
  ({ shows, starts, zero_at, unknown });
const clock = (...stretches: Stretch[]) => ({ round_seconds: 100, spike_seconds: 45, stretches });
const planted = clock(
  stretch("buy_phase", 0, 30), stretch("round", 30, 130), stretch("spike", 70, 115), stretch("spike_detonated", 115, null),
);

describe("time left", () => {
  it("counts down as the game does, up to the next whole second and never below 0:00", () => {
    expect(timeLeftLabel(100)).toBe("1:40");
    expect(timeLeftLabel(71.2)).toBe("1:12");
    expect(timeLeftLabel(0.4)).toBe("0:01");
    expect(timeLeftLabel(0)).toBe("0:00");
    expect(timeLeftLabel(-3)).toBe("0:00");
    // A moment a hair past the second, from adding up times, still reads that second.
    expect(timeLeftLabel(72.0000001)).toBe("1:12");
  });
});

describe("clock words", () => {
  it("says the time left in the buy phase, the round and on the spike, out of the spike's full time", () => {
    expect(clockWords(planted, 12)).toEqual({ text: "Buy phase: 0:18 left" });
    expect(clockWords(planted, 30)).toEqual({ text: "1:40 left in the round" });
    expect(clockWords(planted, 57.6)).toEqual({ text: "1:13 left in the round" });
    expect(clockWords(planted, 70)).toEqual({ text: "Spike planted: 0:45 of 0:45 left" });
    expect(clockWords(planted, 83)).toEqual({ text: "Spike planted: 0:32 of 0:45 left" });
  });

  it("says what ended the spike or the round, never a clock past zero", () => {
    expect(clockWords(planted, 115)).toEqual({ text: "Spike exploded" });
    expect(clockWords(clock(stretch("round", 0, 100), stretch("spike", 40, 85), stretch("spike_defused", 60, null)), 70))
      .toEqual({ text: "Spike defused" });
    expect(clockWords(clock(stretch("round", 0, 100), stretch("round_over", 64, null)), 64)).toEqual({ text: "Round over" });
  });

  it("says when the time left is unknown, and why, never 0:00", () => {
    const why = "The barrier drop was not recorded for this round, so the time left can't be told.";
    expect(clockWords(clock(stretch("round", 0, null, why)), 40)).toEqual({ text: "Time left in the round unknown", why });
    const noPlantTime = "The time of the plant was not recorded, so the spike's time left can't be told.";
    expect(clockWords(clock(stretch("round", 0, 100), stretch("spike", 40, null, noPlantTime)), 50))
      .toEqual({ text: "Spike planted: time left unknown", why: noPlantTime });
    expect(clockWords(null, 40, "The round's start was not recorded, so the time left can't be told."))
      .toEqual({ text: "Time left unknown", why: "The round's start was not recorded, so the time left can't be told." });
    expect(clockWords(undefined, 40)).toEqual({ text: "Time left unknown", why: "The round's clock was not recorded." });
  });
});
