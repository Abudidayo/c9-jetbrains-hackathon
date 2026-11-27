import { describe, expect, it } from "vitest";
import { analyzeMatch } from "@/feedback";
import type { Observation } from "../types";
import { BLUE, buildMatch, cast, kill, RED, repeatRounds } from "../testBuilder";
import { firstMomentPoint, highlightFor, NO_HIGHLIGHT } from "./highlightModel";
import { sampleMatch, sampleReport, sampleReportWithHalves } from "./testSupport";

const find = (observations: Observation[], kind: Observation["kind"]) => {
  const found = observations.find((o) => o.kind === kind);
  if (!found) throw new Error(`no ${kind} observation`);
  return found;
};

describe("highlightFor on the sample", () => {
  const order = find(sampleReport().observations, "opening_utility_order");

  it("draws nothing when no observation is selected", () => {
    expect(highlightFor(sampleMatch, null, 0)).toBe(NO_HIGHLIGHT);
  });

  it("rings the caster positions of the current round's moments, numbered in order", () => {
    const { rings, area } = highlightFor(sampleMatch, order, 0);
    expect(area).toBeNull();
    expect(rings.map((r) => r.order)).toEqual([1, 2, 3]);
    expect(rings.map((r) => r.t_ms)).toEqual([24_000, 27_000, 29_000]);
    expect(rings.map((r) => r.point)).toEqual([
      { x: 4877.6, y: -4230.5 },
      { x: 5201.8, y: -4488.6 },
      { x: 5514.1, y: -5466.8 },
    ]);
    expect(rings.every((r) => r.eventKind === "cast")).toBe(true);
  });

  it("says where the caster stood, never where the ability went", () => {
    const { rings } = highlightFor(sampleMatch, order, 0);
    expect(rings.map((r) => r.tooltip)).toEqual([
      "Omen Dark Cover - cast from here",
      "KAY/O FLASH/drive - cast from here",
      "Jett Tailwind - cast from here",
    ]);
  });

  it("follows the round on screen: another round of the observation shows that round's moments", () => {
    const { rings } = highlightFor(sampleMatch, order, 1);
    expect(rings.map((r) => r.t_ms)).toEqual([27_000, 30_000, 32_000]);
    expect(rings[0]!.point).toEqual({ x: -1704.4, y: -4499.7 });
  });

  it("shows nothing in a round the observation does not include", () => {
    expect(highlightFor(sampleMatch, order, 2).rings).toEqual([]);
    expect(highlightFor(sampleMatch, order, 99).rings).toEqual([]);
  });

  it("draws kills at the victim's position", () => {
    const death = find(sampleReport().observations, "first_death_player");
    const { rings } = highlightFor(sampleMatch, death, 1);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toMatchObject({ eventKind: "kill", point: { x: -2279.9, y: -7459.7 } });
    expect(rings[0]!.tooltip).toBe("player_a3 died to player_b1");
  });
});

describe("cast-area observations", () => {
  const area = find(sampleReport().observations, "opening_cast_area");

  it("add a circle of the grouping radius around the group, in every round", () => {
    if (area.kind !== "opening_cast_area") throw new Error("expected a cast area");
    for (const roundIndex of [0, 2, 1]) {
      const model = highlightFor(sampleMatch, area, roundIndex);
      expect(model.area).toEqual({ center: area.detail.centroid, radius: 600 });
    }
    expect(highlightFor(sampleMatch, area, 0).rings).toHaveLength(1);
    expect(highlightFor(sampleMatch, area, 1).rings).toEqual([]);
  });

  it("are the only kind with a circle", () => {
    for (const o of sampleReportWithHalves().observations) {
      expect(highlightFor(sampleMatch, o, 0).area !== null).toBe(o.kind === "opening_cast_area");
    }
  });
});

describe("missing positions", () => {
  // Three rounds with the same two casts; the second cast of round 2 has no position in the source.
  const match = buildMatch(
    repeatRounds(3, (n) => [
      cast(10_000, "red1", "Dark Cover", { x: 100 * n, y: 0 }),
      cast(12_000, "red2", "Flash", n === 2 ? null : { x: 100 * n, y: 50 }),
    ]),
  );
  const order = analyzeMatch(match).observations.find((o) => o.kind === "opening_utility_order")!;

  it("draws nothing for a moment with no position and keeps the numbering of the others", () => {
    const { rings } = highlightFor(match, order, 1);
    expect(rings.map((r) => [r.order, r.point])).toEqual([[1, { x: 200, y: 0 }]]);
    expect(highlightFor(match, order, 0).rings.map((r) => r.order)).toEqual([1, 2]);
  });

  it("has no note position when the first moment has none, so the caller falls back", () => {
    const first = { ...order, rounds: [{ ...order.rounds[1]!, moments: [order.rounds[1]!.moments[1]!] }] };
    expect(firstMomentPoint(match, first)).toBeNull();
    expect(firstMomentPoint(match, order)).toEqual({ x: 100, y: 0 });
  });

  it("ignores a moment whose event is gone", () => {
    const broken = {
      ...order,
      rounds: [{ ...order.rounds[0]!, moments: [{ ...order.rounds[0]!.moments[0]!, event_index: 99 }] }],
    };
    expect(highlightFor(match, broken, 0).rings).toEqual([]);
  });
});

describe("a plant", () => {
  it("is drawn at the plant position", () => {
    const match = buildMatch(
      repeatRounds(3, () => [
        { type: "plant", t_ms: 30_000, player_id: "red1", site: "B", position: { x: 7, y: 8 } },
        kill(40_000, "red1", "blue1", { x: 1, y: 2 }),
      ]),
    );
    const planted = analyzeMatch(match).observations.find((o) => o.kind === "first_contact_location")!;
    expect(planted.team_id).toBe(RED);
    expect(BLUE).toBe("team_blue");
    const { rings } = highlightFor(match, planted, 0);
    expect(rings).toEqual([expect.objectContaining({ eventKind: "plant", point: { x: 7, y: 8 } })]);
  });
});
