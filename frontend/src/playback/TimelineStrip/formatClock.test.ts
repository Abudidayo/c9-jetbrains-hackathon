import { describe, expect, it } from "vitest";
import { formatClock } from "./formatClock";

describe("formatClock", () => {
  it.each([
    [0, "0:00.0"],
    [1500, "0:01.5"],
    [29000, "0:29.0"],
    [61250, "1:01.3"],
    [-40, "0:00.0"],
  ])("%i ms -> %s", (tMs, expected) => {
    expect(formatClock(tMs)).toBe(expected);
  });
});
