import { describe, expect, it } from "vitest";
import {
  DEFAULT_PIN_WINDOW_MS,
  describeMoment,
  describeWindow,
  formatMomentTime,
  isItemVisibleAt,
  isWholeRound,
  makePin,
  sortPinned,
  wholeRoundWindowMs,
  windowFor,
  WHOLE_ROUND,
} from "./pin";

const item = (pin: { round: number; t_ms: number; window_ms: number } | null) => ({ pin });

describe("isItemVisibleAt", () => {
  it("shows an unpinned item always, even when no moment can be resolved", () => {
    expect(isItemVisibleAt(item(null), { roundNumber: 3, tMs: 99_000 })).toBe(true);
    expect(isItemVisibleAt(item(null), null)).toBe(true);
  });

  it("shows a pinned item only within the window of its time, both ends included", () => {
    const pinned = item({ round: 2, t_ms: 27_000, window_ms: 5000 });
    const at = (tMs: number) => isItemVisibleAt(pinned, { roundNumber: 2, tMs });
    expect(at(27_000)).toBe(true);
    expect(at(22_000)).toBe(true); // exactly the window's start
    expect(at(32_000)).toBe(true); // exactly the window's end
    expect(at(21_999)).toBe(false);
    expect(at(32_001)).toBe(false);
  });

  it("a zero window shows the item at exactly its moment", () => {
    const pinned = item({ round: 1, t_ms: 4000, window_ms: 0 });
    expect(isItemVisibleAt(pinned, { roundNumber: 1, tMs: 4000 })).toBe(true);
    expect(isItemVisibleAt(pinned, { roundNumber: 1, tMs: 4001 })).toBe(false);
  });

  it("compares the round NUMBER, so numbers that skip or repeat are not mistaken for indexes", () => {
    const pinned = item({ round: 9, t_ms: 1000, window_ms: 5000 });
    expect(isItemVisibleAt(pinned, { roundNumber: 9, tMs: 1000 })).toBe(true);
    // Round 1 of the match is index 0 and round 9 could be index 1: neither the index nor round 1 shows it.
    expect(isItemVisibleAt(pinned, { roundNumber: 1, tMs: 1000 })).toBe(false);
    expect(isItemVisibleAt(pinned, { roundNumber: 10, tMs: 1000 })).toBe(false);
  });

  it("hides a pinned item when the moment cannot be resolved (no match, or another one)", () => {
    expect(isItemVisibleAt(item({ round: 1, t_ms: 0, window_ms: 1e9 }), null)).toBe(false);
  });

  it("a window that covers the round shows the item all through it", () => {
    const end = 88_000;
    const pinned = item({ round: 1, t_ms: 20_000, window_ms: wholeRoundWindowMs(20_000, end) });
    for (const tMs of [0, 20_000, end]) expect(isItemVisibleAt(pinned, { roundNumber: 1, tMs })).toBe(true);
  });
});

describe("pins", () => {
  it("makePin writes integers (the contract wants them) and clamps", () => {
    expect(makePin(2, 27_000.6, 4999.5)).toEqual({ round: 2, t_ms: 27_001, window_ms: 5000 });
    expect(makePin(0, -5, -1)).toEqual({ round: 1, t_ms: 0, window_ms: 0 });
    expect(makePin(3, 1000).window_ms).toBe(DEFAULT_PIN_WINDOW_MS);
  });

  it("whole round reaches both ends from wherever the pin was set", () => {
    expect(wholeRoundWindowMs(20_000, 88_000)).toBe(68_000);
    expect(wholeRoundWindowMs(80_000, 88_000)).toBe(80_000);
    expect(isWholeRound({ round: 1, t_ms: 20_000, window_ms: 68_000 }, 88_000)).toBe(true);
    expect(isWholeRound({ round: 1, t_ms: 20_000, window_ms: 67_999 }, 88_000)).toBe(false);
    expect(isWholeRound({ round: 1, t_ms: 0, window_ms: 5000 }, 0)).toBe(false);
    expect(windowFor(WHOLE_ROUND, 20_000, 88_000)).toBe(68_000);
    expect(windowFor(2000, 20_000, 88_000)).toBe(2000);
  });

  it("describes a moment and its window for people", () => {
    expect(formatMomentTime(27_000)).toBe("0:27");
    expect(formatMomentTime(83_400)).toBe("1:23");
    expect(describeMoment({ round: 2, t_ms: 27_000 })).toBe("Round 2 - 0:27");
    expect(describeWindow({ round: 2, t_ms: 27_000, window_ms: 5000 }, 96_000)).toBe("5 s either side");
    expect(describeWindow({ round: 2, t_ms: 27_000, window_ms: 69_000 }, 96_000)).toBe("whole round");
    expect(describeWindow({ round: 2, t_ms: 27_000, window_ms: 69_000 }, null)).toBe("69 s either side");
  });

  it("sortPinned orders by round, then time, then board order, and leaves unpinned items out", () => {
    const rows = [
      { id: "a", pin: { round: 2, t_ms: 5000, window_ms: 1 } },
      { id: "free", pin: null },
      { id: "b", pin: { round: 1, t_ms: 9000, window_ms: 1 } },
      { id: "c", pin: { round: 1, t_ms: 2000, window_ms: 1 } },
      { id: "d", pin: { round: 1, t_ms: 2000, window_ms: 1 } },
    ];
    expect(sortPinned(rows).map((row) => row.id)).toEqual(["c", "d", "b", "a"]);
  });
});
