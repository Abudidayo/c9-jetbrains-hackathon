import { expect, it } from "vitest";
import type { components } from "../api/schema";
import { roundHalves } from "./roundHalves";

type Round = components["schemas"]["Round"];

// An invented team and rounds.
const north = { id: "n", name: "North", rounds_won: null, missing: {} };
const round = (number: number, winner: string | null, northSide: string | null): Round => ({
  number, started_at: null, ended_at: null, winner_team_id: winner, end_reason: null, score_after: null, missing: {},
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

it.each([
  [" Defender ", "North on defense"],
  ["SIDE_DEFENDER", "First half"],
  ["constructor", "First half"],
  ["__proto__", "First half"],
])("names the coach's side only for a side code on the list (%s)", (side, label) => {
  expect(roundHalves([round(1, "n", side), round(2, "s", side)], north)[0].label).toBe(label);
});
