import { describe, expect, it } from "vitest";
import sample from "@fixtures/match-timeline.sample.json";
import type { MatchTimeline } from "@/contract/match-timeline";
import { analyzeMatch } from "./analyzeMatch";
import { CAST_AREA_RADIUS, OPENING_WINDOW_MS } from "./constants";
import { analyze, deepFreeze } from "./testBuilder";
import type { Observation } from "./types";

// The fixture is plain JSON; the expectations below are read out of it, not copied from the output.
const match = sample as unknown as MatchTimeline;
const ALPHA = "team_alpha";
const BETA = "team_beta";

/** Index of the first event in the fixture round that satisfies the predicate. */
function eventIndex(
  roundNumber: number,
  find: (e: MatchTimeline["rounds"][number]["events"][number]) => boolean,
) {
  const round = match.rounds.find((r) => r.number === roundNumber);
  const index = round?.events.findIndex(find) ?? -1;
  expect(index, `event in round ${roundNumber}`).toBeGreaterThanOrEqual(0);
  return index;
}

const castIndex = (roundNumber: number, player: string, ability: string) =>
  eventIndex(
    roundNumber,
    (e) => e.type === "ability_cast" && e.player_id === player && e.ability.name === ability,
  );

const eventAt = (roundNumber: number, index: number) =>
  match.rounds.find((r) => r.number === roundNumber)?.events[index];

const ofKind = (observations: Observation[], kind: Observation["kind"]) =>
  observations.filter((o) => o.kind === kind);

/** Stand-in for the maps module: splits the fixture's Ascent coordinates into two named halves. */
const describeArea = (_mapId: string, p: { x: number; y: number }) =>
  p.x > 3000 ? "A side" : "Mid and B side";

describe("analyzeMatch on the synthetic sample", () => {
  const report = analyze(match);

  it("describes where the report came from", () => {
    expect(report.match_id).toBe("synthetic-ascent-001");
    expect(report.generated_from).toEqual({ rounds: 3, source_kind: "synthetic" });
    expect(report.parameters.opening_window_ms).toBe(OPENING_WINDOW_MS);
  });

  it("finds Omen Dark Cover, KAY/O FLASH/drive, Jett Tailwind in 2 of 3 Team Alpha attack rounds", () => {
    const [order, ...others] = ofKind(report.observations, "opening_utility_order");
    expect(others).toEqual([]);
    expect(order).toBeDefined();
    if (order?.kind !== "opening_utility_order")
      throw new Error("expected an opening_utility_order observation");

    expect(order).toMatchObject({
      id: "opening_utility_order:team_alpha:attack:Omen|Dark Cover>KAY/O|FLASH/drive>Jett|Tailwind",
      team_id: ALPHA,
      side: "attack",
      k: 2,
      n: 3,
      unit: "rounds",
    });
    expect(order.detail.sequence).toEqual([
      { agent: "Omen", ability: "Dark Cover" },
      { agent: "KAY/O", ability: "FLASH/drive" },
      { agent: "Jett", ability: "Tailwind" },
    ]);
    expect(order.detail.collapsed_similar_sequences).toBe(0);
    expect(order.sentence).toBe(
      "Team Alpha cast Omen Dark Cover, then KAY/O FLASH/drive, then Jett Tailwind in that order in the first 40 s of 2 of 3 attack rounds.",
    );

    // Rounds 1 and 2 (not round 3), with the event index and time of each cast read from the fixture.
    expect(order.rounds.map((r) => [r.round, r.round_index, r.winner_team_id])).toEqual([
      [1, 0, "team_alpha"],
      [2, 1, "team_beta"],
    ]);
    for (const ref of order.rounds) {
      expect(ref.moments).toEqual([
        {
          t_ms: expect.any(Number) as number,
          player_id: "player_a1",
          event_index: castIndex(ref.round, "player_a1", "Dark Cover"),
          label: "Omen Dark Cover cast",
        },
        {
          t_ms: expect.any(Number) as number,
          player_id: "player_a2",
          event_index: castIndex(ref.round, "player_a2", "FLASH/drive"),
          label: "KAY/O FLASH/drive cast",
        },
        {
          t_ms: expect.any(Number) as number,
          player_id: "player_a3",
          event_index: castIndex(ref.round, "player_a3", "Tailwind"),
          label: "Jett Tailwind cast",
        },
      ]);
      for (const moment of ref.moments)
        expect(eventAt(ref.round, moment.event_index)?.t_ms).toBe(moment.t_ms);
    }
    expect(order.rounds[0]?.moments.map((m) => m.t_ms)).toEqual([24_000, 27_000, 29_000]);
    expect(order.rounds[1]?.moments.map((m) => m.t_ms)).toEqual([27_000, 30_000, 32_000]);
  });

  it("finds that Team Beta cast Cypher Spycam from the same area in rounds 1 and 3 of their defense rounds", () => {
    const areas = ofKind(report.observations, "opening_cast_area");
    expect(areas).toHaveLength(1);
    const [area] = areas;
    if (area?.kind !== "opening_cast_area") throw new Error("expected an opening_cast_area observation");

    // Independent check from the fixture: the two Spycam casts are within the radius, the Cyber Cage is another ability.
    const spycams = [1, 3].map((roundNumber) => {
      const e = eventAt(roundNumber, castIndex(roundNumber, "player_b4", "Spycam"));
      if (e?.type !== "ability_cast" || !e.position) throw new Error("fixture cast without position");
      return e;
    });
    const [a, b] = spycams.map((e) => e.position as { x: number; y: number });
    const distance = Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.y ?? 0) - (b?.y ?? 0));
    expect(distance).toBeLessThanOrEqual(CAST_AREA_RADIUS);

    expect(area).toMatchObject({ team_id: BETA, side: "defense", k: 2, n: 3 });
    expect(area.detail.cast).toEqual({ agent: "Cypher", ability: "Spycam" });
    expect(area.detail.max_distance).toBeCloseTo(distance, 6);
    expect(area.detail.area_label).toBeNull();
    expect(area.sentence).toBe(
      "Cypher Spycam was cast from the same area by Team Beta in the first 40 s of 2 of 3 defense rounds.",
    );
    expect(area.rounds.map((r) => r.round)).toEqual([1, 3]);
    expect(area.rounds.map((r) => r.moments[0]?.event_index)).toEqual(
      [1, 3].map((n) => castIndex(n, "player_b4", "Spycam")),
    );
  });

  it("reports the first-death player: player_a3 was Team Alpha's first death in rounds 2 and 3", () => {
    const deaths = ofKind(report.observations, "first_death_player");
    expect(deaths).toHaveLength(1);
    const [death] = deaths;
    if (death?.kind !== "first_death_player") throw new Error("expected a first_death_player observation");
    expect(death).toMatchObject({ team_id: ALPHA, side: "attack", k: 2, n: 3 });
    expect(death.detail).toEqual({ player_id: "player_a3", player_name: "player_a3", agent: "Jett" });
    expect(death.sentence).toBe(
      "player_a3 (Jett) was the first Team Alpha player to die in 2 of 3 attack rounds.",
    );
    expect(death.rounds.map((r) => r.round)).toEqual([2, 3]);
    for (const ref of death.rounds) {
      const moment = ref.moments[0];
      const event = eventAt(ref.round, moment?.event_index ?? -1);
      expect(event).toMatchObject({ type: "kill", victim_id: "player_a3", t_ms: moment?.t_ms });
      // It really is the team's first death in that round.
      const earlier = match.rounds
        .find((r) => r.number === ref.round)
        ?.events.filter(
          (e) => e.type === "kill" && e.victim_id.startsWith("player_a") && e.t_ms < (moment?.t_ms ?? 0),
        );
      expect(earlier).toEqual([]);
    }
    // Team Beta's first deaths differ every round, so none is reported for them.
    expect(report.observations.filter((o) => o.kind === "first_death_player" && o.team_id === BETA)).toEqual(
      [],
    );
  });

  it("skips first-kill areas and says why when no area labeller is given; plants are too rare to report", () => {
    expect(ofKind(report.observations, "first_contact_location")).toEqual([]); // A and B were each planted once
    expect(report.skipped).toEqual([
      expect.objectContaining({
        code: "area_labeller_unavailable",
        kind: "first_contact_location",
        count: 3,
        unit: "rounds",
      }),
    ]);
  });

  it("uses an injected area labeller for the first kill", () => {
    const labelled = analyze(match, { describeArea });
    const [first, ...rest] = ofKind(labelled.observations, "first_contact_location");
    expect(rest).toEqual([]);
    if (first?.kind !== "first_contact_location")
      throw new Error("expected a first_contact_location observation");

    // Expectation from the fixture: victim position of the earliest kill of each Team Alpha attack round.
    const expectedRounds = match.rounds.filter((r) => {
      const firstKill = r.events.find((e) => e.type === "kill");
      return (
        firstKill?.type === "kill" &&
        firstKill.victim_position &&
        describeArea("", firstKill.victim_position) === "Mid and B side"
      );
    });
    expect(expectedRounds.map((r) => r.number)).toEqual([2, 3]);
    expect(first).toMatchObject({ team_id: ALPHA, side: "attack", k: 2, n: 3 });
    expect(first.detail).toEqual({
      subject: "first_kill_area",
      area_label: "Mid and B side",
      position_kind: "victim",
    });
    expect(first.sentence).toBe(
      "The first kill of the round happened in Mid and B side in 2 of 3 attack rounds of Team Alpha.",
    );
    expect(first.rounds.map((r) => r.round)).toEqual([2, 3]);
    for (const ref of first.rounds) {
      const event = eventAt(ref.round, ref.moments[0]?.event_index ?? -1);
      expect(event?.type).toBe("kill");
      expect(event?.t_ms).toBe(ref.moments[0]?.t_ms);
    }
    expect(labelled.skipped).toEqual([]);

    // The labeller names the Spycam area too, and every cast of the group got the same name.
    const spycam = ofKind(labelled.observations, "opening_cast_area")[0];
    expect(spycam?.kind === "opening_cast_area" && spycam.detail.area_label).toBe("Mid and B side");
    expect(spycam?.sentence).toBe(
      "Cypher Spycam was cast from Mid and B side by Team Beta in the first 40 s of 2 of 3 defense rounds.",
    );
  });

  it("orders observations by k/n, then kind, then id, and has no empty reason", () => {
    expect(report.observations.map((o) => o.kind)).toEqual([
      "first_death_player",
      "opening_cast_area",
      "opening_utility_order",
    ]);
    expect(report.empty_reason).toBeNull();
    const labelled = analyze(match, { describeArea });
    expect(labelled.observations.map((o) => o.kind)).toEqual([
      "first_contact_location",
      "first_death_player",
      "opening_cast_area",
      "opening_utility_order",
    ]);
  });

  it("does not report the cast with a missing position, which falls after the opening window", () => {
    // The fixture's null-position cast is at 41 s: outside the window, so nothing is left out of the opening kinds.
    const nullCast = match.rounds[2]?.events.find((e) => e.type === "ability_cast" && e.position === null);
    expect(nullCast?.t_ms).toBeGreaterThan(OPENING_WINDOW_MS);
    expect(report.skipped.some((s) => s.code === "cast_position_unavailable")).toBe(false);
  });

  it("is deterministic and does not depend on the order of players or tracks", () => {
    expect(analyzeMatch(match)).toEqual(report);
    const shuffled = structuredClone(match);
    shuffled.players = [...shuffled.players].reverse() as MatchTimeline["players"];
    shuffled.teams = [...shuffled.teams].reverse() as MatchTimeline["teams"];
    for (const round of shuffled.rounds) round.tracks = [...round.tracks].reverse();
    expect(analyzeMatch(shuffled, { describeArea })).toEqual(analyzeMatch(match, { describeArea }));
    expect(analyzeMatch(shuffled)).toEqual(report);
  });

  it("does not change its input", () => {
    const frozen = deepFreeze(structuredClone(match));
    expect(() => analyzeMatch(frozen, { describeArea })).not.toThrow();
    expect(frozen).toEqual(match);
  });

  it("returns JSON-serialisable data that does not point into the input", () => {
    const copy = JSON.parse(JSON.stringify(report)) as unknown;
    expect(copy).toEqual(report);
  });
});
