import { expect, it } from "vitest";
import type { components } from "../api/schema";
import { roundHalves, scoreAfter } from "./roundHalves";

type Round = components["schemas"]["Round"];

// Invented teams and rounds.
const north = { id: "n", name: "North", rounds_won: null, missing: {} };
const south = { id: "s", name: "South", rounds_won: null, missing: {} };
const round = (number: number, winner: string | null, northSide: string | null): Round => ({
  number, started_at: null, ended_at: null, winner_team_id: winner, end_reason: null, missing: {},
  teams: [
    { team_id: "n", side: northSide, credits: null, loadout_value: null, missing: {} },
    { team_id: "s", side: null, credits: null, loadout_value: null, missing: {} },
  ],
});

it("groups the rounds by half and names the coach's side only when every round recorded the same one", () => {
  const rounds = [
    round(1, "n", "defender"), round(12, "s", "defender"),
    round(13, "n", "attacker"), round(14, "n", null),
    round(25, "s", "attacker"), round(26, "n", "defender"),
  ];
  expect(roundHalves(rounds, north).map(({ label, rounds }) => [label, rounds.map((item) => item.number)])).toEqual([
    ["North on defense", [1, 12]],
    ["Second half", [13, 14]],
    ["Overtime", [25, 26]],
  ]);
  expect(roundHalves(rounds, undefined)[0].label).toBe("First half");
});

it("counts the score after the chosen round, and leaves it unknown after a round with no recorded winner", () => {
  const rounds = [round(1, "n", null), round(2, "s", null), round(3, "n", null), round(4, null, null), round(5, "s", null)];
  expect(scoreAfter(rounds, 1, [north, south])).toEqual([1, 0]);
  expect(scoreAfter(rounds, 3, [north, south])).toEqual([2, 1]);
  expect(scoreAfter(rounds, 4, [north, south])).toBeNull();
  expect(scoreAfter(rounds, 5, [north, south])).toBeNull();
  expect(scoreAfter(rounds, 9, [north, south])).toBeNull();
});
