import { describe, expect, it } from "vitest";
import sample from "@fixtures/match-timeline.sample.json";
import type { MatchTimeline } from "@/contract/match-timeline";
import { matchWith, track } from "../testing/syntheticMatch";
import {
  distinctEventTimes,
  getRoundIndex,
  nextEventTime,
  playerStateAt,
  previousEventTime,
  trailPoints,
  visibleMapEvents,
  describeEvent,
} from "./index";

const fixture = sample as unknown as MatchTimeline;
const p = "p_x1";
const q = "p_y1";

function stateOf(match: MatchTimeline, id: string, t: number) {
  return playerStateAt(getRoundIndex(match, 0)!, id, t);
}

describe("interpolation", () => {
  const match = matchWith({
    tracks: [
      track(p, [
        [0, 0, 0],
        [500, 100, 200],
        [1000, 100, 400],
      ]),
    ],
  });

  it("is exact at a sample", () => {
    expect(stateOf(match, p, 500)).toMatchObject({ status: "alive", position: { x: 100, y: 200 } });
    expect(stateOf(match, p, 0).position).toEqual({ x: 0, y: 0 });
  });

  it("is linear between two samples", () => {
    expect(stateOf(match, p, 250).position).toEqual({ x: 50, y: 100 });
    expect(stateOf(match, p, 750).position).toEqual({ x: 100, y: 300 });
  });

  it("copes with irregular sampling inside the gap limit", () => {
    const irregular = matchWith({
      tracks: [
        track(p, [
          [0, 0, 0],
          [100, 10, 0],
          [900, 90, 0],
        ]),
      ],
      sample_rate_hz: 1,
    });
    expect(stateOf(irregular, p, 500).position?.x).toBeCloseTo(50);
  });

  it("handles unsorted samples and duplicate times without NaN", () => {
    const messy = matchWith({
      tracks: [
        track(p, [
          [500, 5, 5],
          [0, 0, 0],
          [500, 6, 6],
          [1000, 10, 10],
        ]),
      ],
    });
    const s = stateOf(messy, p, 750);
    expect(Number.isFinite(s.position!.x)).toBe(true);
  });
});

describe("unknown positions", () => {
  it("is unknown before the first sample and after a track that ended without a kill (not dead)", () => {
    const match = matchWith({
      tracks: [
        track(p, [
          [1000, 1, 1],
          [1500, 2, 2],
        ]),
      ],
    });
    expect(stateOf(match, p, 500)).toMatchObject({ status: "unknown", position: null, lastKnown: null });
    expect(stateOf(match, p, 5000)).toMatchObject({
      status: "unknown",
      position: null,
      lastKnown: { x: 2, y: 2 },
    });
  });

  it("never interpolates across a gap longer than twice the nominal interval", () => {
    // 2 Hz: interval 500 ms, limit 1000 ms. Exactly 1000 is fine, 1001 is a gap.
    const ok = matchWith({
      tracks: [
        track(p, [
          [0, 0, 0],
          [1000, 10, 0],
        ]),
      ],
    });
    expect(stateOf(ok, p, 500).status).toBe("alive");
    const gap = matchWith({
      tracks: [
        track(p, [
          [0, 0, 0],
          [1001, 10, 0],
        ]),
      ],
    });
    expect(stateOf(gap, p, 500)).toMatchObject({ status: "unknown", lastKnown: { x: 0, y: 0 } });
    expect(stateOf(gap, p, 1001).status).toBe("alive");
    expect(stateOf(gap, p, 0).status).toBe("alive");
  });

  it("round 2 of the sample: player_a5 is unknown for its 12 s gap and alive on both sides of it", () => {
    const round = fixture.rounds[1]!;
    const t = round.tracks.find((tr) => tr.player_id === "player_a5")!;
    let gapIndex = -1;
    for (let i = 1; i < t.t_ms.length; i++) if (t.t_ms[i]! - t.t_ms[i - 1]! > 1000) gapIndex = i;
    expect(gapIndex).toBeGreaterThan(0);
    const before = t.t_ms[gapIndex - 1]!;
    const after = t.t_ms[gapIndex]!;
    expect(after - before).toBe(12_000);
    const index = getRoundIndex(fixture, 1)!;
    expect(playerStateAt(index, "player_a5", before).status).toBe("alive");
    const inside = playerStateAt(index, "player_a5", before + 6000);
    expect(inside).toMatchObject({ status: "unknown", position: null });
    expect(inside.lastKnown).toEqual({ x: t.x[gapIndex - 1], y: t.y[gapIndex - 1] });
    expect(playerStateAt(index, "player_a5", after).status).toBe("alive");
  });

  it("infers the interval from the track when sample_rate_hz is null (median)", () => {
    const samples: [number, number, number][] = [];
    for (let i = 0; i < 10; i++) samples.push([i * 200, i, 0]);
    samples.push([2000 + 1000, 20, 0]); // 1000 ms gap = 5x the median 200
    const match = matchWith({ sample_rate_hz: null, tracks: [track(p, samples)] });
    expect(stateOf(match, p, 500).status).toBe("alive");
    expect(stateOf(match, p, 2500).status).toBe("unknown");
    // A single sample has no interval: nothing can be called a gap.
    const single = matchWith({ sample_rate_hz: null, tracks: [track(p, [[0, 0, 0]])] });
    expect(stateOf(single, p, 100).status).toBe("unknown");
  });
});

describe("deaths", () => {
  const kill = (t_ms: number, victim_position: { x: number; y: number } | null) =>
    ({ type: "kill", t_ms, player_id: q, victim_id: p, position: { x: 0, y: 0 }, victim_position }) as const;
  const tr = track(p, [
    [0, 0, 0],
    [500, 5, 5],
    [1000, 9, 9],
  ]);

  it("a kill makes the victim dead at the victim position from that time on", () => {
    const match = matchWith({ tracks: [tr], events: [kill(1000, { x: 7, y: 7 })] });
    expect(stateOf(match, p, 999).status).toBe("alive");
    expect(stateOf(match, p, 1000)).toMatchObject({
      status: "dead",
      position: { x: 7, y: 7 },
      diedAtMs: 1000,
    });
    expect(stateOf(match, p, 15_000).status).toBe("dead");
  });

  it("without a victim position the death is at the last sample", () => {
    const match = matchWith({ tracks: [tr], events: [kill(1200, null)] });
    expect(stateOf(match, p, 1300)).toMatchObject({ status: "dead", position: { x: 9, y: 9 } });
  });

  it("a track that ends with no kill is unknown, not dead", () => {
    const match = matchWith({ tracks: [tr], events: [] });
    expect(stateOf(match, p, 5000).status).toBe("unknown");
  });

  it("a player with no track is not_tracked, until a kill names them", () => {
    const none = matchWith({ tracks: [] });
    expect(stateOf(none, p, 100).status).toBe("not_tracked");
    const killed = matchWith({ tracks: [], events: [kill(500, { x: 1, y: 1 })] });
    expect(stateOf(killed, p, 100).status).toBe("not_tracked");
    expect(stateOf(killed, p, 600).status).toBe("dead");
  });
});

describe("round end and indexes", () => {
  it("uses duration_ms, else the last sample or event time, else 0", () => {
    const t = track(p, [
      [0, 0, 0],
      [4000, 1, 1],
    ]);
    expect(getRoundIndex(matchWith({ duration_ms: 9000, tracks: [t] }), 0)!.endMs).toBe(9000);
    expect(getRoundIndex(matchWith({ duration_ms: null, tracks: [t] }), 0)!.endMs).toBe(4000);
    const ev = { type: "plant", t_ms: 6000, player_id: null, site: "A", position: null } as const;
    expect(getRoundIndex(matchWith({ duration_ms: null, tracks: [t], events: [ev] }), 0)!.endMs).toBe(6000);
    expect(getRoundIndex(matchWith({ duration_ms: null }), 0)!.endMs).toBe(0);
  });

  it("memoises per match and round", () => {
    expect(getRoundIndex(fixture, 0)).toBe(getRoundIndex(fixture, 0));
    expect(getRoundIndex(fixture, 99)).toBeNull();
  });
});

describe("events", () => {
  it("selects the window, keeps plants until the end, and leaves a cast without a position off the map only", () => {
    const round = getRoundIndex(fixture, 2)!; // round 3 has the null-position cast at 41 s
    const nullCast = round.events.find((e) => e.type === "ability_cast" && e.position === null)!;
    expect(nullCast.tMs).toBe(41_000);
    expect(visibleMapEvents(round, 41_500).some((e) => e.index === nullCast.index)).toBe(false);
    expect(round.events.some((e) => e.index === nullCast.index)).toBe(true);
    expect(describeEvent(fixture, nullCast)).toContain("position unavailable");

    const r1 = getRoundIndex(fixture, 0)!;
    const at = (t: number) => visibleMapEvents(r1, t).map((e) => `${e.type}@${e.tMs}`);
    expect(at(18_000)).toContain("ability_cast@18000");
    expect(at(20_900)).toContain("ability_cast@18000");
    expect(at(21_000)).not.toContain("ability_cast@18000"); // window is (t - 3 s, t]
    expect(at(17_999)).not.toContain("ability_cast@18000");
    expect(at(48_000)).toContain("plant@48000");
    expect(at(87_000)).toContain("plant@48000"); // stays until the round ends
    expect(at(47_999)).not.toContain("plant@48000");
  });

  it("describes a cast as where the caster stood", () => {
    const round = getRoundIndex(fixture, 0)!;
    const cast = round.events.find((e) => e.type === "ability_cast")!;
    expect(describeEvent(fixture, cast)).toMatch(/cast from here$/);
  });

  it("events with the same time all stay, in file order, and navigation skips to distinct times", () => {
    const e = (t: number, name: string) =>
      ({
        type: "ability_cast",
        t_ms: t,
        player_id: p,
        ability: { slot: "Ability1", name },
        position: { x: 1, y: 1 },
        position_kind: "caster",
      }) as const;
    const round = getRoundIndex(matchWith({ events: [e(1000, "a"), e(1000, "b"), e(2000, "c")] }), 0)!;
    expect(round.events.map((x) => x.ability?.name)).toEqual(["a", "b", "c"]);
    expect(visibleMapEvents(round, 1000)).toHaveLength(2);
    expect(distinctEventTimes(round)).toEqual([1000, 2000]);
    expect(nextEventTime(round, 0)).toBe(1000);
    expect(nextEventTime(round, 1000)).toBe(2000);
    expect(nextEventTime(round, 2000)).toBeNull();
    expect(previousEventTime(round, 2000)).toBe(1000);
    expect(previousEventTime(round, 1000)).toBeNull();
  });
});

describe("trails", () => {
  it("ends at the live position and starts after any gap", () => {
    const t = track(p, [
      [0, 0, 0],
      [500, 1, 0],
      [3000, 2, 0],
      [3500, 3, 0],
      [4000, 4, 0],
    ]);
    const round = getRoundIndex(matchWith({ tracks: [t], duration_ms: 5000 }), 0)!;
    const tr = round.tracks.get(p)!;
    expect(trailPoints(tr, 3750, 2000, { x: 3.5, y: 0 })).toEqual([2, 0, 3, 0, 3.5, 0]);
    expect(trailPoints(tr, 3750, 4000, { x: 3.5, y: 0 })).toEqual([2, 0, 3, 0, 3.5, 0]); // nothing from before the gap
    expect(trailPoints(tr, 500, 2000, { x: 1, y: 0 })).toEqual([0, 0, 1, 0, 1, 0]);
  });
});
