import { describe, expect, it } from "vitest";
import { timestampMicros } from "../api/timestamps";
import { abilityInfo } from "../map/abilities";
import type { Timeline } from "../map/frame";
import { markText, roundMarks, spreadOut } from "./roundMarks";

// Invented players and times, for the tests only.
const startAt = "2030-01-01T12:00:00Z";
const at = (seconds: number) => new Date(Date.parse(startAt) + seconds * 1000).toISOString();
const roster = [
  { player_id: "ana", name: "Ana", team_id: "north", missing: {} },
  { player_id: "cy", name: "Cy", team_id: "south", missing: {} },
] satisfies Timeline["roster"];
const events = [
  { kind: "cast", at: at(70), time_recorded: true, player_id: "ana", ability_id: "Q", charges_left: 0, cast_position: null,
    position_source: null, missing: {} },
  { kind: "kill", at: at(70), time_recorded: true, killer_id: "ana", victim_id: "cy" },
  { kind: "spike", at: at(80), time_recorded: false, action: "player-completed-plantbomb", player_id: "cy", site: "A Site",
    missing: {} },
  { kind: "spike", at: at(95), time_recorded: true, action: "player-completed-defusebomb", player_id: "ana", missing: {} },
  { kind: "cast", at: at(96), time_recorded: true, player_id: "cy", ability_id: "E", charges_left: 0, cast_position: null,
    position_source: null, missing: {} },
  { kind: "kill", at: at(200), time_recorded: true, killer_id: "cy", victim_id: "ana" },
] as Timeline["events"];
const timeline = { game_id: "g", round_number: 1, players: [], events, roster, missing: {}, alive: [], star_uses: [] } as unknown as Timeline;
const colours = new Map([["north", "coach"], ["south", "opponent"]] as const);
const marks = (overrides: Partial<Parameters<typeof roundMarks>[0]> = {}) => roundMarks({
  timeline, frameAt: null, start: timestampMicros(startAt), duration: 100,
  clock: { barriers_drop: 30, round_seconds: 100, spike_seconds: 45, stretches: [] },
  colours, settings: { kills: true, abilities: true }, showResult: true, ...overrides,
});

describe("roundMarks", () => {
  it("lists the barrier drop, uses, kills, the plant and the defuse in time order, inside the round only", () => {
    const shown = marks();
    expect(shown.map(({ kind, seconds }) => [kind, seconds])).toEqual([
      ["barriers", 30], ["kill", 70], ["cast", 70], ["plant", 80], ["defused", 95], ["cast", 96],
    ]);
    expect(shown.map(markText)).toEqual([
      "Barriers drop", "Ana killed Cy", `Ana used ${abilityInfo(null, "Q").name}`, "Cy planted the spike on A Site",
      "Spike defused", `Cy used ${abilityInfo(null, "E").name}`,
    ]);
    // A player's name carries their team, so the words can show it in its colour.
    expect(shown[1].words).toEqual([{ text: "Ana", team: "coach" }, { text: " killed " }, { text: "Cy", team: "opponent" }]);
    expect(shown[1].team).toBe("coach");
    // A plant whose time was not recorded keeps its place and says so.
    expect(shown[3].timed).toBe(false);
  });

  it("leaves out the defuse where the result can't be shown", () => {
    expect(marks({ showResult: false }).map(({ kind }) => kind)).not.toContain("defused");
  });

  it("says a player who killed themselves died", () => {
    const fall: Timeline["events"] = [
      { kind: "kill", at: at(70), time_recorded: true, killer_id: "ana", victim_id: "ana", label: "selfkill" },
    ];
    const [, mark] = marks({ timeline: { ...timeline, events: fall } });
    expect(mark).toMatchObject({ kind: "kill", seconds: 70, team: "coach" });
    expect(mark.words.map(({ text }) => text).join("")).toBe("Ana died");
  });

  it("follows the coach's settings for kills and abilities", () => {
    expect(marks({ settings: { kills: false, abilities: true } }).map(({ kind }) => kind)).toEqual(["barriers", "cast", "plant", "defused", "cast"]);
    expect(marks({ settings: { kills: true, abilities: false } }).map(({ kind }) => kind)).toEqual(["barriers", "kill", "plant", "defused"]);
  });

  it("marks the use that put up a Toxic Screen, as it is that use's own record", () => {
    const screen = { kind: "cast", at: at(61), time_recorded: true, player_id: "ana", ability_id: "toxic-screen", charges_left: 0,
      cast_position: null, position_source: null, missing: {}, screen_deploy: true };
    const shown = marks({ timeline: { ...timeline, events: [screen] as Timeline["events"] } });
    expect(shown.map(({ kind, seconds }) => [kind, seconds])).toEqual([["barriers", 30], ["cast", 61]]);
  });

  it("guesses nothing: no barrier drop without one, and no marks without a round time", () => {
    expect(marks({ clock: { barriers_drop: null, round_seconds: 100, spike_seconds: 45, stretches: [] } })[0].kind).toBe("kill");
    expect(marks({ clock: null })[0].kind).toBe("kill");
    expect(marks({ duration: null })).toEqual([]);
  });

  it("says the spike was planted without naming a planter or site it doesn't have", () => {
    const plant = { kind: "spike", at: at(50), time_recorded: true, action: "player-completed-plantbomb", player_id: null, missing: {} };
    const shown = marks({ timeline: { ...timeline, events: [plant] as Timeline["events"] } });
    expect(shown.map(markText)).toEqual(["Barriers drop", "Spike planted"]);
  });
});

describe("spreadOut", () => {
  const centres = (spread: { x: number }[]) => spread.map(({ x }) => x);

  it("leaves marks that don't touch where they are", () => {
    expect(spreadOut([10, 40, 90], [12, 12, 12], 100)).toEqual([
      { x: 10, width: 12 }, { x: 40, width: 12 }, { x: 90, width: 12 },
    ]);
  });

  it("spreads a crowd evenly round where it really happened", () => {
    expect(centres(spreadOut([50, 50, 50], [10, 10, 10], 100))).toEqual([40, 50, 60]);
  });

  it("keeps marks of different widths apart by their own widths", () => {
    // A spike (15) and a use (8) at the same moment end up touching, not covering each other.
    const [spike, use] = spreadOut([50, 50], [15, 8], 100);
    expect(use.x - spike.x).toBeCloseTo((15 + 8) / 2);
    expect((spike.x + use.x) / 2).toBeCloseTo(50);
  });

  it("keeps a crowd at an edge inside the bar", () => {
    expect(centres(spreadOut([0, 1], [10, 10], 100))).toEqual([5, 15]);
    expect(centres(spreadOut([99, 100], [10, 10], 100))).toEqual([85, 95]);
  });

  it("joins crowds that meet once spread", () => {
    const spread = centres(spreadOut([20, 22, 30, 31], [6, 6, 6, 6], 100));
    for (let index = 1; index < spread.length; index++) expect(spread[index] - spread[index - 1]).toBeCloseTo(6);
    expect(spread.reduce((sum, x) => sum + x, 0) / spread.length).toBeCloseTo(25.75);
  });

  it("shares the room when the marks can't all fit, so none covers another", () => {
    const spread = spreadOut(Array.from({ length: 20 }, () => 50), Array.from({ length: 20 }, () => 8), 100);
    expect(spread.every(({ width }) => width === 5)).toBe(true);
    expect(spread[0].x - spread[0].width / 2).toBeCloseTo(0);
    expect(spread.at(-1)!.x + spread.at(-1)!.width / 2).toBeCloseTo(100);
    for (let index = 1; index < spread.length; index++) expect(spread[index].x - spread[index - 1].x).toBeCloseTo(5);
  });
});
