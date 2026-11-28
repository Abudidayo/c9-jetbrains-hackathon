import { describe, expect, it } from "vitest";
import { BLUE, buildMatch, kill, RED, repeatRounds, round } from "../testBuilder";
import { analyzeMatch } from "@/feedback";
import { eligibleRounds, filterOptions, groupObservations, roundResult } from "./grouping";
import { KIND_LABELS, formatMoment, panelKindOf } from "./kinds";
import { sampleMatch, sampleReportWithHalves } from "./testSupport";

const none = { teamId: null, side: null, kind: null };

describe("groupObservations", () => {
  const report = sampleReportWithHalves();

  it("groups by team in the match's order, then attack before defense", () => {
    const groups = groupObservations(sampleMatch, report, none);
    expect(groups.map((g) => `${g.teamId}:${g.side}`)).toEqual(["team_alpha:attack", "team_beta:defense"]);
  });

  it("keeps the report's own order inside a group", () => {
    const [alpha] = groupObservations(sampleMatch, report, none);
    expect(alpha!.observations.map((o) => o.id)).toEqual(
      report.observations.filter((o) => o.team_id === "team_alpha").map((o) => o.id),
    );
    expect(alpha!.observations.map(panelKindOf)).toEqual(["first_kill_area", "first_death", "utility_order"]);
  });

  it("filters by team, side and kind, and combines them", () => {
    expect(groupObservations(sampleMatch, report, { ...none, teamId: "team_beta" })).toHaveLength(1);
    expect(groupObservations(sampleMatch, report, { ...none, side: "attack" }).map((g) => g.teamId)).toEqual([
      "team_alpha",
    ]);
    const kindOnly = groupObservations(sampleMatch, report, { ...none, kind: "first_death" });
    expect(kindOnly.flatMap((g) => g.observations).map(panelKindOf)).toEqual(["first_death"]);
    expect(
      groupObservations(sampleMatch, report, { teamId: "team_beta", side: "attack", kind: null }),
    ).toEqual([]);
  });

  it("offers only the filter values some observation has", () => {
    const options = filterOptions(sampleMatch, report);
    expect(options.teams.map((t) => t.id)).toEqual(["team_alpha", "team_beta"]);
    expect(options.sides).toEqual(["attack", "defense"]);
    expect(options.kinds).toEqual(["utility_order", "cast_area", "first_kill_area", "first_death"]);
  });

  it("tells a plant site from a first kill area", () => {
    const planted = buildMatch(
      repeatRounds(3, () => [{ type: "plant", t_ms: 40_000, player_id: "red1", site: "A", position: null }]),
    );
    expect(analyzeMatch(planted).observations.map(panelKindOf)).toEqual(["plant_site"]);
    expect(KIND_LABELS.plant_site).toBe("Plant site");
    expect(report.observations.map(panelKindOf)).toContain("first_kill_area");
  });
});

describe("eligibleRounds", () => {
  const report = sampleReportWithHalves();

  it("lists the n rounds a team played on a side, in round order", () => {
    const order = report.observations.find((o) => o.kind === "opening_utility_order")!;
    expect(eligibleRounds(sampleMatch, order)).toEqual([
      { roundIndex: 0, round: 1 },
      { roundIndex: 1, round: 2 },
      { roundIndex: 2, round: 3 },
    ]);
  });

  it("is null when the count does not agree with n", () => {
    const order = report.observations.find((o) => o.kind === "opening_utility_order")!;
    expect(eligibleRounds(sampleMatch, { ...order, n: 4 })).toBeNull();
  });

  it("follows the side swap at half time: defense rounds are the ones the other team attacked", () => {
    const firstDeath = (n: number) => [kill(1000 * n, "blue1", "red1")];
    const rounds = [
      ...repeatRounds(3, firstDeath),
      ...[4, 5, 6].map((n) => round(n, BLUE, firstDeath(n), BLUE)),
    ];
    const match = buildMatch(rounds);
    const observations = analyzeMatch(match).observations.filter((o) => o.team_id === RED);
    const defense = observations.find((o) => o.side === "defense")!;
    expect(eligibleRounds(match, defense)).toEqual([
      { roundIndex: 3, round: 4 },
      { roundIndex: 4, round: 5 },
      { roundIndex: 5, round: 6 },
    ]);
    const attack = observations.find((o) => o.side === "attack")!;
    expect(eligibleRounds(match, attack)?.map((r) => r.round)).toEqual([1, 2, 3]);
  });
});

describe("round results and times", () => {
  it("states the winner as a plain fact", () => {
    const ref = (round_index: number, winner: string | null) => ({
      round: round_index + 1,
      round_index,
      winner_team_id: winner,
      moments: [],
    });
    expect(roundResult(sampleMatch, ref(1, "team_beta"))).toBe("Round 2 - Team Beta won");
    expect(roundResult(sampleMatch, ref(0, null))).toBe("Round 1 - result not recorded");
  });

  it("formats moments as m:ss, rounding down", () => {
    expect(formatMoment(0)).toBe("0:00");
    expect(formatMoment(27_000)).toBe("0:27");
    expect(formatMoment(59_999)).toBe("0:59");
    expect(formatMoment(61_000)).toBe("1:01");
    expect(formatMoment(-5)).toBe("0:00");
  });
});
