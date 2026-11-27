import { describe, expect, it } from "vitest";
import type { MatchTimeline } from "@/contract/match-timeline";
import { analyzeMatch } from "./analyzeMatch";
import { CAST_AREA_RADIUS, MIN_ELIGIBLE_ROUNDS, MIN_OBSERVED_ROUNDS, OPENING_WINDOW_MS } from "./constants";
import {
  BLUE,
  RED,
  analyze,
  buildMatch,
  cast,
  deepFreeze,
  kill,
  plant,
  players,
  repeatRounds,
  round,
} from "./testBuilder";
import type { Observation } from "./types";

const ofKind = <K extends Observation["kind"]>(observations: Observation[], kind: K) =>
  observations.filter((o): o is Extract<Observation, { kind: K }> => o.kind === kind);

// Red's agents: red1 Omen, red2 KAY/O, red3 Jett. Their opening routine in these tests: smoke, flash, dash.
const routine = (t = 10_000) => [
  cast(t, "red1", "Dark Cover"),
  cast(t + 3_000, "red2", "FLASH/drive"),
  cast(t + 5_000, "red3", "Tailwind"),
];

describe("the thresholds", () => {
  it("are the documented named constants", () => {
    expect(MIN_ELIGIBLE_ROUNDS).toBe(3);
    expect(MIN_OBSERVED_ROUNDS).toBe(2);
    expect(OPENING_WINDOW_MS).toBe(40_000);
  });
});

describe("opening_utility_order", () => {
  it("needs the same casts in the same order in k >= 2 of n >= 3 attack rounds", () => {
    const twoOfThree = buildMatch([
      round(1, RED, routine()),
      round(2, RED, routine(12_000)),
      round(3, RED, []),
    ]);
    const [order] = ofKind(analyze(twoOfThree).observations, "opening_utility_order");
    expect(order).toMatchObject({ k: 2, n: 3, team_id: RED });

    const oneOfThree = buildMatch([round(1, RED, routine()), round(2, RED, []), round(3, RED, [])]);
    expect(analyze(oneOfThree).observations).toEqual([]);
  });

  it("matches an ordered subsequence: other casts may sit in between, order may not change", () => {
    const rounds = [
      round(1, RED, [cast(5_000, "red1", "Dark Cover"), cast(9_000, "red2", "FLASH/drive")]),
      round(2, RED, [
        cast(5_000, "red1", "Dark Cover"),
        cast(7_000, "red4", "Recon Bolt"),
        cast(9_000, "red2", "FLASH/drive"),
      ]),
      round(3, RED, [cast(5_000, "red2", "FLASH/drive"), cast(9_000, "red1", "Dark Cover")]),
    ];
    const [order, ...rest] = analyze(buildMatch(rounds)).observations;
    expect(rest).toEqual([]);
    expect(order).toMatchObject({ kind: "opening_utility_order", k: 2, n: 3 });
    expect(order?.rounds.map((r) => r.round)).toEqual([1, 2]);
    // Round 2 points at the two casts of the sequence, not at the Recon Bolt between them.
    expect(order?.rounds[1]?.moments.map((m) => m.event_index)).toEqual([0, 2]);
  });

  it("prefers the longest sequence and drops the sub-sequences it fully explains", () => {
    const rounds = repeatRounds(3, (n) => (n === 3 ? [] : routine()));
    const observations = ofKind(analyze(buildMatch(rounds)).observations, "opening_utility_order");
    expect(observations).toHaveLength(1);
    expect(observations[0]?.detail.sequence).toHaveLength(3);
  });

  it("keeps a shorter sequence that recurs in more rounds than the longer one", () => {
    const rounds = [
      round(1, RED, routine()),
      round(2, RED, routine(12_000)),
      round(3, RED, [cast(8_000, "red1", "Dark Cover"), cast(11_000, "red2", "FLASH/drive")]),
    ];
    const observations = ofKind(analyze(buildMatch(rounds)).observations, "opening_utility_order");
    expect(observations.map((o) => [o.detail.sequence.length, o.k, o.n])).toEqual([
      [2, 3, 3], // smoke then flash: 3 of 3, listed first
      [3, 2, 3], // the full routine: 2 of 3
    ]);
  });

  it("counts a run of four casts once instead of listing each of its 3-cast pieces", () => {
    const four = [
      cast(5_000, "red1", "Dark Cover"),
      cast(8_000, "red2", "FLASH/drive"),
      cast(10_000, "red3", "Tailwind"),
      cast(12_000, "red4", "Recon Bolt"),
    ];
    const observations = ofKind(
      analyze(buildMatch(repeatRounds(3, () => four))).observations,
      "opening_utility_order",
    );
    expect(observations).toHaveLength(1);
    expect(observations[0]?.detail.sequence.map((c) => c.ability)).toEqual([
      "Dark Cover",
      "FLASH/drive",
      "Tailwind",
    ]);
    expect(observations[0]?.detail.collapsed_similar_sequences).toBe(3);
    expect(observations[0]?.k).toBe(3);
  });

  it("ignores casts after the 40 s window and keeps a cast at exactly 40 s", () => {
    const atLimit = repeatRounds(3, () => [
      cast(5_000, "red1", "Dark Cover"),
      cast(OPENING_WINDOW_MS, "red2", "FLASH/drive"),
    ]);
    expect(ofKind(analyze(buildMatch(atLimit)).observations, "opening_utility_order")).toHaveLength(1);

    const late = repeatRounds(3, () => [
      cast(5_000, "red1", "Dark Cover"),
      cast(OPENING_WINDOW_MS + 1, "red2", "FLASH/drive"),
    ]);
    const report = analyze(buildMatch(late));
    expect(report.observations).toEqual([]);
    expect(report.empty_reason).toMatch(/at least 2 of at least 3/);
  });

  it("counts only the casts of the attacking team", () => {
    const rounds = repeatRounds(3, () => [...routine(), cast(5_000, "blue4", "Spycam")]);
    const kinds = analyze(buildMatch(rounds, { players: players() })).observations.filter(
      (o) => o.kind === "opening_utility_order",
    );
    expect(kinds).toHaveLength(1);
    expect(kinds[0]?.team_id).toBe(RED);
    expect(kinds[0]?.side).toBe("attack");
  });

  it("leaves out casts it cannot identify and counts them", () => {
    const noAgent = players().map((p) => (p.id === "red2" ? { ...p, agent: null } : p));
    const rounds = repeatRounds(3, () => [
      ...routine(),
      cast(6_000, "red4", null),
      cast(6_500, "ghost", "Smoke"),
    ]);
    const report = analyze(buildMatch(rounds, { players: noAgent }));
    const skip = report.skipped.find(
      (s) => s.code === "cast_identity_unknown" && s.kind === "opening_utility_order",
    );
    // per round: red2's flash (no agent), red4's cast (no ability name), the unknown player's cast
    expect(skip?.count).toBe(9);
    const [order] = ofKind(report.observations, "opening_utility_order");
    expect(order?.detail.sequence.map((c) => c.ability)).toEqual(["Dark Cover", "Tailwind"]);
  });
});

describe("sides and round numbers", () => {
  it("uses the attacking team of each round when the sides swap at half time", () => {
    const rounds = [
      ...repeatRounds(3, () => routine(), 10), // red attacks rounds 10-12 (the "first half")
      ...[13, 14, 15].map((n) =>
        round(
          n,
          BLUE,
          [...routine(), cast(8_000, "blue1", "Poison Cloud"), cast(9_000, "blue2", "Boom Bot")],
          BLUE,
        ),
      ),
    ];
    const report = analyze(buildMatch(rounds));
    const orders = ofKind(report.observations, "opening_utility_order");
    // Red's casts in rounds 13-15 come from the defending team and are not part of red's attack sequence.
    const red = orders.filter((o) => o.team_id === RED);
    expect(red).toHaveLength(1);
    expect(red[0]).toMatchObject({ side: "attack", k: 3, n: 3 });
    expect(red[0]?.rounds.map((r) => r.round)).toEqual([10, 11, 12]);
    // Blue attacks rounds 13-15 and has its own two-cast sequence there.
    const blue = orders.filter((o) => o.team_id === BLUE);
    expect(blue).toHaveLength(1);
    expect(blue[0]).toMatchObject({ side: "attack", k: 3, n: 3 });
    expect(blue[0]?.rounds.map((r) => r.round)).toEqual([13, 14, 15]);
  });

  it("gives attack and defense rounds separate n", () => {
    const rounds = [
      ...[1, 2, 3].map((n) => round(n, RED, [])),
      ...[4, 5, 6, 7].map((n) => round(n, BLUE, [cast(8_000, "red4", "Recon Bolt", { x: 100, y: 100 })])),
    ];
    const areas = ofKind(analyze(buildMatch(rounds)).observations, "opening_cast_area");
    expect(areas).toHaveLength(1);
    expect(areas[0]).toMatchObject({ team_id: RED, side: "defense", k: 4, n: 4 });
  });

  it("handles overtime round numbers and alternating attackers", () => {
    const ot = [25, 26, 27, 28, 29, 30].map((n) =>
      round(n, n % 2 === 1 ? RED : BLUE, n % 2 === 1 ? routine() : []),
    );
    const [order] = ofKind(analyze(buildMatch(ot)).observations, "opening_utility_order");
    expect(order).toMatchObject({ k: 3, n: 3, team_id: RED });
    expect(order?.rounds.map((r) => r.round)).toEqual([25, 27, 29]);
    expect(order?.rounds.map((r) => r.round_index)).toEqual([0, 2, 4]);
  });

  it("orders rounds by round number even when the input is not in order", () => {
    const rounds = [round(3, RED, routine()), round(1, RED, routine()), round(2, RED, [])];
    const [order] = analyze(buildMatch(rounds)).observations;
    expect(order?.rounds.map((r) => [r.round, r.round_index])).toEqual([
      [1, 1],
      [3, 0],
    ]);
  });

  it("leaves out rounds whose attacking team is unknown and counts them", () => {
    const rounds = [...repeatRounds(3, () => routine()), round(4, "team_nobody", routine())];
    const report = analyze(buildMatch(rounds));
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ code: "round_attacker_unknown", kind: "all", count: 1 }),
    );
    expect(ofKind(report.observations, "opening_utility_order")[0]?.n).toBe(3);
  });
});

describe("small samples", () => {
  it("reports nothing for a team with fewer than 3 attack rounds, and says why", () => {
    const rounds = [round(1, RED, routine()), round(2, RED, routine()), round(3, BLUE, [])];
    const report = analyze(buildMatch(rounds));
    expect(report.observations).toEqual([]);
    expect(report.empty_reason).toBe(
      "No team played 3 or more rounds on the same side in this match, so nothing is reported.",
    );
    // red attack (2 rounds), blue defense (2), blue attack (1) and red defense (1) are all below the minimum
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ code: "side_below_minimum_rounds", count: 4, unit: "team_sides" }),
    );
  });

  it("still reports the sides that have enough rounds and counts the ones that do not", () => {
    const rounds = [...repeatRounds(3, () => routine()), round(4, BLUE, [])];
    const report = analyze(buildMatch(rounds));
    expect(ofKind(report.observations, "opening_utility_order")).toHaveLength(1);
    // red defense (1 round) and blue attack (1 round) are below the minimum; blue defense (3) is fine.
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ code: "side_below_minimum_rounds", count: 2 }),
    );
  });

  it("returns an empty list with a reason for an empty rounds array", () => {
    const report = analyze(buildMatch([]));
    expect(report).toMatchObject({
      match_id: "test-match",
      generated_from: { rounds: 0, source_kind: "synthetic" },
      observations: [],
      skipped: [],
      empty_reason: "The match has no rounds, so there is nothing to count.",
    });
  });

  it("returns an empty list with a reason for a match with zero casts", () => {
    const report = analyze(buildMatch(repeatRounds(4, () => [])));
    expect(report.observations).toEqual([]);
    expect(report.skipped).toEqual([]);
    expect(report.empty_reason).toBe(
      "Nothing was seen in at least 2 of at least 3 comparable rounds of this match.",
    );
  });

  it("does not pad: a match where nothing repeats gives no observations", () => {
    const rounds = [
      round(1, RED, [cast(5_000, "red1", "Dark Cover", { x: 0, y: 0 })]),
      round(2, RED, [cast(5_000, "red2", "FLASH/drive", { x: 5_000, y: 0 })]),
      round(3, RED, [cast(5_000, "red3", "Tailwind", { x: 0, y: 5_000 })]),
    ];
    const report = analyze(buildMatch(rounds));
    expect(report.observations).toEqual([]);
    expect(report.empty_reason).not.toBeNull();
  });
});

describe("opening_cast_area", () => {
  const at = (x: number, y = 0) => ({ x, y });

  it("groups casts of the same ability whose caster positions are within the radius", () => {
    const rounds = [
      round(1, RED, [cast(8_000, "red1", "Dark Cover", at(0))]),
      round(2, RED, [cast(9_000, "red1", "Dark Cover", at(CAST_AREA_RADIUS))]), // exactly on the radius: same area
      round(3, RED, [cast(9_000, "red1", "Dark Cover", at(CAST_AREA_RADIUS + 1))]), // just outside of round 1
    ];
    const [area, ...rest] = ofKind(analyze(buildMatch(rounds)).observations, "opening_cast_area");
    expect(rest).toEqual([]);
    expect(area).toMatchObject({ k: 2, n: 3 });
    expect(area?.rounds.map((r) => r.round)).toEqual([1, 2]);
    expect(area?.detail.centroid).toEqual({ x: CAST_AREA_RADIUS / 2, y: 0 });
    expect(area?.detail.max_distance).toBe(CAST_AREA_RADIUS);
  });

  it("requires every cast of a group to be within the radius of every other", () => {
    // 0, 500, 1000 on a line: 0-500 and 500-1000 are close, 0-1000 is not. Only two rounds can be grouped.
    const rounds = [0, 500, 1000].map((x, i) =>
      round(i + 1, RED, [cast(8_000, "red1", "Dark Cover", at(x))]),
    );
    const [area, ...rest] = ofKind(analyze(buildMatch(rounds)).observations, "opening_cast_area");
    expect(rest).toEqual([]);
    expect(area?.k).toBe(2);
  });

  it("never mixes abilities or agents", () => {
    const rounds = [
      round(1, RED, [cast(8_000, "red1", "Dark Cover")]),
      round(2, RED, [cast(8_000, "red1", "Paranoia")]),
      round(3, RED, [cast(8_000, "red2", "Dark Cover")]),
    ];
    expect(analyze(buildMatch(rounds)).observations).toEqual([]);
  });

  it("skips casts with a null position and counts them", () => {
    const rounds = [
      round(1, RED, [cast(8_000, "red1", "Dark Cover", at(0))]),
      round(2, RED, [cast(8_000, "red1", "Dark Cover", at(100))]),
      round(3, RED, [cast(8_000, "red1", "Dark Cover", null)]),
    ];
    const report = analyze(buildMatch(rounds));
    const [area] = ofKind(report.observations, "opening_cast_area");
    expect(area).toMatchObject({ k: 2, n: 3 });
    expect(report.skipped).toEqual([
      expect.objectContaining({
        code: "cast_position_unavailable",
        kind: "opening_cast_area",
        count: 1,
        unit: "casts",
      }),
    ]);
  });

  it("does not guess when too many positions are missing", () => {
    const rounds = [
      round(1, RED, [cast(8_000, "red1", "Dark Cover", at(0))]),
      round(2, RED, [cast(8_000, "red1", "Dark Cover", null)]),
      round(3, RED, [cast(8_000, "red1", "Dark Cover", null)]),
    ];
    const report = analyze(buildMatch(rounds));
    expect(report.observations).toEqual([]);
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ code: "cast_position_unavailable", count: 2 }),
    );
  });

  it("does not let a null-position cast count toward the sequence either way", () => {
    // Sequences use identity only, so null positions do not hide a routine from opening_utility_order.
    const rounds = repeatRounds(3, () => [
      cast(5_000, "red1", "Dark Cover", null),
      cast(9_000, "red2", "FLASH/drive", null),
    ]);
    const report = analyze(buildMatch(rounds));
    expect(ofKind(report.observations, "opening_utility_order")).toHaveLength(1);
    expect(ofKind(report.observations, "opening_cast_area")).toEqual([]);
  });

  it("uses an injected area name only when it names every cast of the group the same", () => {
    const rounds = [0, 100, 200].map((x, i) => round(i + 1, RED, [cast(8_000, "red1", "Dark Cover", at(x))]));
    const match = buildMatch(rounds);
    const calls: [string, { x: number; y: number }][] = [];
    const same = analyze(match, {
      describeArea: (mapId, p) => {
        calls.push([mapId, p]);
        return "A Main";
      },
    });
    const [named] = ofKind(same.observations, "opening_cast_area");
    expect(named?.detail.area_label).toBe("A Main");
    expect(named?.sentence).toBe(
      "Omen Dark Cover was cast from A Main by Red Squad in the first 40 s of 3 of 3 attack rounds.",
    );
    expect(calls.every(([mapId]) => mapId === "map-test")).toBe(true);

    const mixed = analyze(match, { describeArea: (_id, p) => (p.x < 150 ? "A Main" : "A Site") });
    const [unnamed] = ofKind(mixed.observations, "opening_cast_area");
    expect(unnamed?.detail.area_label).toBeNull();
    expect(unnamed?.sentence).toContain("from the same area");

    const nothing = analyze(match, { describeArea: () => null });
    expect(ofKind(nothing.observations, "opening_cast_area")[0]?.detail.area_label).toBeNull();
  });

  it("never calls the labeller when the map id is unknown", () => {
    const rounds = [0, 100, 200].map((x, i) => round(i + 1, RED, [cast(8_000, "red1", "Dark Cover", at(x))]));
    let called = 0;
    const report = analyze(buildMatch(rounds, { mapId: null }), {
      describeArea: () => {
        called += 1;
        return "A Main";
      },
    });
    expect(called).toBe(0);
    expect(ofKind(report.observations, "opening_cast_area")[0]?.detail.area_label).toBeNull();
  });

  it("finds two different places for the same ability when it was cast from both", () => {
    const rounds = [0, 50, 5_000, 5_050].map((x, i) =>
      round(i + 1, RED, [cast(8_000, "red1", "Dark Cover", at(x))]),
    );
    const areas = ofKind(analyze(buildMatch(rounds)).observations, "opening_cast_area");
    expect(areas.map((a) => [a.k, a.n, a.rounds.map((r) => r.round)])).toEqual([
      [2, 4, [1, 2]],
      [2, 4, [3, 4]],
    ]);
  });
});

describe("first_contact_location", () => {
  const withKill = (n: number, victimAt: { x: number; y: number } | null) =>
    round(n, RED, [
      kill(20_000, "red1", "blue1", victimAt),
      kill(30_000, "blue2", "red2", { x: 9_999, y: 9_999 }),
    ]);

  it("counts plant sites without any area labeller", () => {
    const rounds = [
      round(1, RED, [plant(50_000, "red2", "A")]),
      round(2, RED, [plant(60_000, "red2", "A")]),
      round(3, RED, [plant(55_000, "red2", "B")]),
    ];
    const report = analyze(buildMatch(rounds));
    const [site] = ofKind(report.observations, "first_contact_location");
    expect(site).toMatchObject({ k: 2, n: 3, team_id: RED, side: "attack" });
    expect(site?.detail).toEqual({ subject: "plant_site", site: "A" });
    expect(site?.sentence).toBe("Red Squad planted on site A in 2 of 3 attack rounds.");
    expect(site?.rounds.map((r) => [r.round, r.moments[0]?.event_index, r.moments[0]?.t_ms])).toEqual([
      [1, 0, 50_000],
      [2, 0, 60_000],
    ]);
  });

  it("skips plants without a site and counts them", () => {
    const rounds = [
      round(1, RED, [plant(50_000, "red2", "A")]),
      round(2, RED, [plant(50_000, "red2", null)]),
      round(3, RED, [plant(50_000, "red2", null)]),
    ];
    const report = analyze(buildMatch(rounds));
    expect(report.observations).toEqual([]);
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ code: "plant_site_unknown", count: 2, unit: "plants" }),
    );
  });

  it("groups the first kill by area name and uses the victim position", () => {
    const rounds = [
      withKill(1, { x: 1, y: 1 }),
      withKill(2, { x: 2, y: 2 }),
      withKill(3, { x: 5_000, y: 5_000 }),
    ];
    const seen: { x: number; y: number }[] = [];
    const report = analyze(buildMatch(rounds), {
      describeArea: (_id, p) => {
        seen.push(p);
        return p.x < 100 ? "Mid" : "B Site";
      },
    });
    const [first] = ofKind(report.observations, "first_contact_location");
    expect(first).toMatchObject({ k: 2, n: 3 });
    expect(first?.detail).toEqual({ subject: "first_kill_area", area_label: "Mid", position_kind: "victim" });
    // Only the first kill of each round was labelled, not the later one at 9 999.
    expect(seen.every((p) => p.x !== 9_999)).toBe(true);
    expect(first?.rounds[0]?.moments[0]).toEqual({
      t_ms: 20_000,
      player_id: "red1",
      event_index: 0,
      label: "First kill: blue1-name died to red1-name",
    });
  });

  it("takes the earliest kill even if events arrive out of order", () => {
    const events = [
      kill(30_000, "blue2", "red2", { x: 9_999, y: 9_999 }),
      kill(20_000, "red1", "blue1", { x: 1, y: 1 }),
    ];
    const rounds = [1, 2, 3].map((n) => round(n, RED, events));
    const [first] = ofKind(
      analyze(buildMatch(rounds), { describeArea: (_i, p) => `at ${p.x}` }).observations,
      "first_contact_location",
    );
    expect(first?.detail).toMatchObject({ area_label: "at 1" });
    expect(first?.rounds[0]?.moments[0]?.event_index).toBe(1); // index into the unsorted input
  });

  it("skips first kills it cannot place or name, and says how many", () => {
    const rounds = [withKill(1, { x: 1, y: 1 }), withKill(2, null), withKill(3, { x: 7, y: 7 })];
    const report = analyze(buildMatch(rounds), { describeArea: (_i, p) => (p.x === 7 ? null : "Mid") });
    expect(ofKind(report.observations, "first_contact_location")).toEqual([]);
    expect(report.skipped).toEqual([
      expect.objectContaining({ code: "area_not_labelled", count: 1 }),
      expect.objectContaining({ code: "kill_position_unavailable", count: 1 }),
    ]);
  });

  it("skips first-kill areas, with a reason, when there is no labeller or no map id", () => {
    const rounds = [withKill(1, { x: 1, y: 1 }), withKill(2, { x: 1, y: 1 }), round(3, RED, [])];
    const none = analyze(buildMatch(rounds));
    expect(ofKind(none.observations, "first_contact_location")).toEqual([]);
    expect(none.skipped).toEqual([
      expect.objectContaining({
        code: "area_labeller_unavailable",
        kind: "first_contact_location",
        count: 2,
      }),
    ]);
    const noMap = analyze(buildMatch(rounds, { mapId: null }), { describeArea: () => "Mid" });
    expect(noMap.skipped).toEqual([expect.objectContaining({ code: "area_labeller_unavailable", count: 2 })]);
  });
});

describe("first_death_player", () => {
  it("reports the same player being their team's first death, for either side", () => {
    const rounds = [
      round(1, BLUE, [kill(20_000, "blue1", "red3"), kill(25_000, "blue1", "red1")]),
      round(2, BLUE, [kill(30_000, "blue2", "red3")]),
      round(3, BLUE, [kill(15_000, "blue2", "red1"), kill(18_000, "blue2", "red3")]),
    ];
    const report = analyze(buildMatch(rounds));
    const [death, ...rest] = ofKind(report.observations, "first_death_player");
    expect(rest).toEqual([]);
    expect(death).toMatchObject({ team_id: RED, side: "defense", k: 2, n: 3 });
    expect(death?.detail).toEqual({ player_id: "red3", player_name: "red3-name", agent: "Jett" });
    expect(death?.sentence).toBe(
      "red3-name (Jett) was the first Red Squad player to die in 2 of 3 defense rounds.",
    );
    expect(death?.rounds.map((r) => [r.round, r.moments[0]?.event_index, r.moments[0]?.player_id])).toEqual([
      [1, 0, "red3"],
      [2, 0, "red3"],
    ]);
  });

  it("breaks a tie between simultaneous deaths by what the events say, not by input order", () => {
    const a = kill(20_000, "blue1", "red1");
    const b = kill(20_000, "blue2", "red2");
    const forward = buildMatch([1, 2, 3].map((n) => round(n, RED, [a, b])));
    const backward = buildMatch([1, 2, 3].map((n) => round(n, RED, [b, a])));
    const f = ofKind(analyze(forward).observations, "first_death_player");
    const g = ofKind(analyze(backward).observations, "first_death_player");
    expect(f.map((o) => o.detail.player_id)).toEqual(["red1"]);
    expect(g.map((o) => o.detail.player_id)).toEqual(["red1"]);
    expect(f[0]?.id).toBe(g[0]?.id);
  });

  it("counts kills of unknown victims instead of guessing", () => {
    const rounds = repeatRounds(3, () => [kill(10_000, "blue1", "stranger")]);
    const report = analyze(buildMatch(rounds));
    expect(report.observations).toEqual([]);
    expect(report.skipped).toContainEqual(
      expect.objectContaining({
        code: "victim_unknown",
        kind: "first_death_player",
        count: 3,
        unit: "kills",
      }),
    );
  });

  it("handles deaths with no killer", () => {
    const rounds = repeatRounds(3, () => [kill(10_000, null, "red1")]);
    const [death] = ofKind(analyze(buildMatch(rounds)).observations, "first_death_player");
    expect(death?.rounds[0]?.moments[0]?.label).toBe("red1-name died");
  });
});

describe("ties and ordering", () => {
  it("gives the same sequence for casts with identical t_ms whichever way the source wrote them", () => {
    const omen = cast(5_000, "red1", "Dark Cover");
    const jett = cast(5_000, "red3", "Tailwind");
    const later = cast(9_000, "red2", "FLASH/drive");
    const a = buildMatch([
      round(1, RED, [omen, jett, later]),
      round(2, RED, [jett, omen, later]),
      round(3, RED, [later, omen, jett]), // out of time order on purpose
    ]);
    const b = buildMatch([
      round(1, RED, [jett, omen, later]),
      round(2, RED, [omen, jett, later]),
      round(3, RED, [later, jett, omen]),
    ]);
    const ra = analyze(a);
    const rb = analyze(b);
    // Same sequences, ids and counts; only the event indexes follow each input's own order. Simultaneous casts are
    // ordered by player id (red1 before red3), a fixed convention since their real order is not known.
    const strip = (r: ReturnType<typeof analyze>) => r.observations.map((o) => [o.id, o.k, o.n, o.sentence]);
    expect(strip(ra)).toEqual(strip(rb));
    const [order] = ofKind(ra.observations, "opening_utility_order");
    expect(order?.sentence).toBe(
      "Red Squad cast Omen Dark Cover, then Jett Tailwind, then KAY/O FLASH/drive in that order in the first 40 s of 3 of 3 attack rounds.",
    );
  });

  it("orders by k/n, then kind, then id, comparing fractions exactly", () => {
    const rounds = [
      round(1, RED, [...routine(), plant(50_000, "red2", "A"), kill(20_000, "blue1", "red3")]),
      round(2, RED, [...routine(), plant(50_000, "red2", "A"), kill(20_000, "blue1", "red3")]),
      round(3, RED, [...routine(), plant(50_000, "red2", "B"), kill(20_000, "blue1", "red3")]),
      round(4, RED, [kill(20_000, "blue1", "red1")]),
    ];
    const { observations } = analyze(buildMatch(rounds));
    const ratios = observations.map((o) => o.k / o.n);
    expect(ratios).toEqual([...ratios].sort((x, y) => y - x));
    const keys = observations.map((o) => [o.k / o.n, o.kind, o.id] as const);
    for (let i = 1; i < keys.length; i += 1) {
      const [pr, pk, pid] = keys[i - 1] ?? [0, "", ""];
      const [r, k, id] = keys[i] ?? [0, "", ""];
      expect(pr > r || (pr === r && (pk < k || (pk === k && pid < id)))).toBe(true);
    }
  });
});

describe("determinism and purity", () => {
  const match = buildMatch([
    ...repeatRounds(3, () => [...routine(), kill(20_000, "blue1", "red3"), plant(50_000, "red2", "A")]),
    round(4, BLUE, [cast(8_000, "red4", "Recon Bolt", { x: 5, y: 5 })]),
    round(5, BLUE, [cast(8_000, "red4", "Recon Bolt", { x: 9, y: 9 })]),
    round(6, BLUE, [cast(8_000, "red4", "Recon Bolt", { x: 12, y: 3 })]),
  ]);
  const options = { describeArea: () => "Somewhere" };

  it("gives deep-equal output for the same input", () => {
    expect(analyze(match, options)).toEqual(analyze(structuredClone(match), options));
  });

  it("does not depend on the order of players, teams or tracks", () => {
    const shuffled = structuredClone(match);
    shuffled.players = [...shuffled.players].reverse() as MatchTimeline["players"];
    shuffled.teams = [...shuffled.teams].reverse() as MatchTimeline["teams"];
    for (const r of shuffled.rounds)
      r.tracks = [{ player_id: "red1", t_ms: [0], x: [0], y: [0] }, ...r.tracks].reverse();
    expect(analyze(shuffled, options)).toEqual(analyze(match, options));
  });

  it("does not change its input", () => {
    const frozen = deepFreeze(structuredClone(match));
    expect(() => analyzeMatch(frozen, options)).not.toThrow();
    expect(frozen).toEqual(match);
  });

  it("produces something to check in the first place", () => {
    const kinds = new Set(analyze(match, options).observations.map((o) => o.kind));
    expect([...kinds].sort()).toEqual([
      "first_contact_location",
      "first_death_player",
      "opening_cast_area",
      "opening_utility_order",
    ]);
  });
});

describe("honest wording", () => {
  it("never uses a banned word in any generated text, across every kind and skip reason", () => {
    // analyze() scans every string of every report it returns; this match exercises every kind and every skip code.
    const noAgent = players().map((p) => (p.id === "red5" ? { ...p, agent: null } : p));
    const rounds = [
      ...repeatRounds(3, (n) => [
        ...routine(),
        cast(7_000, "red5", "Nanoswarm"),
        cast(8_000, "red4", "Recon Bolt", n === 3 ? null : { x: 1, y: 1 }),
        kill(20_000, "blue1", "red3", n === 2 ? null : { x: 1, y: 1 }),
        kill(22_000, "blue1", "ghost"),
        plant(50_000, "red2", n === 3 ? null : "A"),
      ]),
      round(4, "team_nobody", []),
      round(5, BLUE, []),
    ];
    const report = analyze(buildMatch(rounds, { players: noAgent }), {
      describeArea: (_i, p) => (p.x === 1 ? "A Main" : null),
    });
    const kinds = new Set(report.observations.map((o) => o.kind));
    expect(kinds.size).toBe(4);
    expect(new Set(report.skipped.map((s) => s.code))).toEqual(
      new Set([
        "round_attacker_unknown",
        "side_below_minimum_rounds",
        "cast_identity_unknown",
        "cast_position_unavailable",
        "kill_position_unavailable",
        "plant_site_unknown",
        "victim_unknown",
      ]),
    );
  });

  it("states every area observation as where the caster stood", () => {
    const rounds = [0, 10, 20].map((x, i) =>
      round(i + 1, RED, [cast(8_000, "red1", "Dark Cover", { x, y: 0 })]),
    );
    const { observations } = analyze(buildMatch(rounds));
    for (const o of observations) {
      expect(o.sentence).not.toMatch(/placed at|landed|lands|landing/i);
      if (o.kind === "opening_cast_area") expect(o.sentence).toContain("cast from");
    }
  });
});
