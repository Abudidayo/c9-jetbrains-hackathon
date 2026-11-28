import { describe, expect, it } from "vitest";
import { buildMatch, rng } from "../testing/syntheticMatch";
import { allPlayerStatesAt, getMatchIndex, getRoundIndex } from "./index";

describe("engine performance on a big match (24 rounds, 10 players, 16 Hz, 100 s)", () => {
  const match = buildMatch({ rounds: 24, players: 10, hz: 16, durationMs: 100_000 });
  const ids = match.players.map((player) => player.id);

  it("answers 10 000 random position queries quickly", () => {
    const random = rng(7);
    const index = getMatchIndex(match);
    for (let r = 0; r < 24; r++) index.round(r); // build outside the timed part
    const start = performance.now();
    let alive = 0;
    for (let i = 0; i < 10_000; i++) {
      const round = getRoundIndex(match, Math.floor(random() * 24))!;
      const states = allPlayerStatesAt(round, ids.slice(0, 1), random() * 100_000);
      if (states[0]!.status === "alive") alive++;
    }
    const elapsed = performance.now() - start;
    expect(alive).toBeGreaterThan(9000);
    // Generous: a laptop does this in a few ms. A linear scan per query would take seconds.
    expect(elapsed).toBeLessThan(500);
  });

  it("a whole frame (all 10 players) is far below a frame budget", () => {
    const round = getRoundIndex(match, 3)!;
    const start = performance.now();
    for (let i = 0; i < 1000; i++) allPlayerStatesAt(round, ids, 1000 + i * 90);
    expect((performance.now() - start) / 1000).toBeLessThan(0.5); // ms per frame
  });

  it("index building is linear-ish in the number of samples", () => {
    const build = (rounds: number) => {
      const m = buildMatch({ rounds, players: 10, hz: 16, durationMs: 100_000 });
      const start = performance.now();
      for (let r = 0; r < rounds; r++) getRoundIndex(m, r);
      return performance.now() - start;
    };
    // Best of several runs: one run is easily doubled by a GC pause or a busy machine, the fastest run is not.
    const best = (rounds: number) => Math.min(...Array.from({ length: 5 }, () => build(rounds)));
    build(2); // warm up
    const small = Math.max(best(4), 0.5);
    const large = best(24); // 6x the data
    expect(large).toBeLessThan(small * 6 * 5 + 50);
    expect(large).toBeLessThan(2000);
  });
});
