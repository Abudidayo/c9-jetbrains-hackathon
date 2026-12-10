import { expect, it } from "vitest";
import type { components } from "../api/schema";
import { roundResult } from "./roundResult";

// Invented teams and round for checking the wording of the result.
const teams = [
  { id: "north", name: "North", rounds_won: 1, missing: {} },
  { id: "south", name: "South", rounds_won: 0, missing: {} },
] satisfies components["schemas"]["Team"][];
const unavailable = "No round-end reason was recorded.";
const round = {
  number: 1, started_at: null, ended_at: null, winner_team_id: "north", end_reason: null, teams: [],
  missing: { end_reason: unavailable },
} satisfies components["schemas"]["Round"];

it.each([
  ["elimination", "all of South killed"],
  ["explosion", "spike exploded"],
  ["SpikeDetonated", "spike exploded"],
  ["timeExpired", "time ran out"],
  ["bombDEFUSED", "spike defused"],
  ["teamSurrendered", "South surrendered"],
  ["FORFEIT", "South surrendered"],
  ["overtimeForfeit", "South surrendered"],
  ["overtimeTimeExpired", "time ran out"],
  ["overtime", "how it ended unavailable"],
  ["roundVoided", "how it ended unavailable"],
])("labels %s in coach's words", (end_reason, how) => {
  const result = roundResult({ ...round, end_reason }, teams);
  expect(result.how).toBe(how);
  expect(result.label).toBe(`North won, ${how}`);
  expect(result.label).not.toContain(end_reason);
  expect(result.title).toBeUndefined();
});

it.each([
  ["teamELIMINATED", "all opponents killed"],
  ["teamSurrendered", "opponents surrendered"],
])("labels %s when team names are missing", (end_reason, how) => {
  expect(roundResult({ ...round, end_reason }, []).label).toBe(`Winner unknown, ${how}`);
});

it("explains why a missing round reason is unavailable", () => {
  expect(roundResult(round, teams)).toMatchObject({
    how: "how it ended unavailable", label: "North won, how it ended unavailable", title: unavailable,
  });
});
