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
  score_after: [{ team_id: "north", rounds_won: 1 }, { team_id: "south", rounds_won: 0 }],
  missing: { end_reason: unavailable },
} satisfies components["schemas"]["Round"];

it.each([
  ["elimination", "all of South killed"],
  ["explosion", "spike exploded"],
  ["SpikeDetonated", "spike exploded"],
  ["timeExpired", "time ran out"],
  ["Round timer expired", "time ran out"],
  ["TIME_LIMIT_EXPIRED", "time ran out"],
  ["TIME_LIMIT_REACHED", "time ran out"],
  ["TIME_LIMIT_EXTENDED", "how it ended unavailable"],
  ["time", "how it ended unavailable"],
  ["bombDEFUSED", "spike defused"],
  ["teamSurrendered", "South surrendered"],
  ["FORFEIT", "South surrendered"],
  ["overtimeForfeit", "South surrendered"],
  ["overtimeTimeExpired", "time ran out"],
  ["overtime", "how it ended unavailable"],
  ["OVER_TIME", "how it ended unavailable"],
  ["OVER_TIME_FORFEIT", "South surrendered"],
  ["over time", "how it ended unavailable"],
  ["roundVoided", "how it ended unavailable"],
  ["SPIKEDEFUSED", "spike defused"],
  ["Spikedefused", "spike defused"],
  ["BOMBEXPLODED", "spike exploded"],
  ["TEAMELIMINATED", "all of South killed"],
  ["ELIMINATIONOVERTIME", "all of South killed"],
  ["TEAMSURRENDERED", "South surrendered"],
  ["ROUNDTIMEREXPIRED", "time ran out"],
  ["DEFUSEFAILED", "how it ended unavailable"],
  ["SURRENDER_CANCELLED", "how it ended unavailable"],
  ["SURRENDER_VOTE_FAILED", "how it ended unavailable"],
])("labels %s in coach's words", (end_reason, how) => {
  const result = roundResult({ ...round, end_reason }, teams);
  expect(result.how).toBe(how);
  expect(result.label).toBe(`North won, ${how}`);
  expect(result.label).not.toContain(end_reason);
  if (how === "how it ended unavailable") {
    expect(result.title).toBe("The record's wording for how the round ended wasn't recognised.");
  } else {
    expect(result.title).toBeUndefined();
  }
});

it.each([
  ["teamELIMINATED", "all opponents killed"],
  ["teamSurrendered", "opponents surrendered"],
])("labels %s when team names are missing", (end_reason, how) => {
  expect(roundResult({ ...round, end_reason }, []).label).toBe(`Winner unknown, ${how}`);
});

it("recognises explosion words and gives a forfeit or surrender precedence when it knows every word", () => {
  for (const end_reason of ["BOMB_EXPLODED_FORFEIT", "SURRENDER_DEFUSED", "ELIMINATION_FORFEIT"]) {
    expect(roundResult({ ...round, end_reason }, teams), end_reason)
      .toMatchObject({ how: "South surrendered", spikeEnding: undefined });
  }
  for (const end_reason of ["EXPLOIT", "EXPLOIT_FORFEIT", "SURRENDER_AFTER_DEFUSE"]) {
    expect(roundResult({ ...round, end_reason }, teams), end_reason)
      .toMatchObject({ how: "how it ended unavailable", spikeEnding: undefined });
  }
  for (const end_reason of ["BOMB_EXPLODED", "bombExploded", "SPIKE_DETONATED"]) {
    expect(roundResult({ ...round, end_reason }, teams), end_reason)
      .toMatchObject({ how: "spike exploded", spikeEnding: "exploded" });
  }
});

it.each(["BOMB_EXPLODED_AFTER_FAILED_DEFUSE", "DEFUSE_FAILED"])("leaves the unrecognised ending %s unavailable", (end_reason) => {
  expect(roundResult({ ...round, end_reason }, teams)).toMatchObject({
    how: "how it ended unavailable", spikeEnding: undefined, title: "The record's wording for how the round ended wasn't recognised.",
  });
});

it("recognises time up, time over and out of time only as whole words", () => {
  for (const reason of ["TIME_UPDATED", "RUNTIME_UP", "TIME_OVERFLOW", "OUT_OF_TIMEOUT", "WITHOUT_OF_TIME"]) {
    expect(roundResult({ ...round, end_reason: reason }, teams).how, reason).toBe("how it ended unavailable");
  }
  for (const reason of ["time up", "TIMEUP", "TIME_UP", "time over", "TIME_OVER", "TIMEOVER",
    "out of time", "OUT_OF_TIME", "OUTOFTIME", "RoundTimeUp"]) {
    expect(roundResult({ ...round, end_reason: reason }, teams).how, reason).toBe("time ran out");
  }
});

it("says Team unknown won when the recorded winner has a blank name", () => {
  const unnamed = [{ ...teams[0], name: "   " }, teams[1]];
  expect(roundResult({ ...round, end_reason: "explosion" }, unnamed).label).toBe("Team unknown won, spike exploded");
});

it("explains why a missing round reason is unavailable", () => {
  expect(roundResult(round, teams)).toMatchObject({
    how: "how it ended unavailable", label: "North won, how it ended unavailable", title: unavailable,
  });
});

it("explains a blank round reason, which the service doesn't report as missing", () => {
  expect(roundResult({ ...round, end_reason: "  ", missing: {} }, teams)).toMatchObject({
    how: "how it ended unavailable", title: "The record's wording for how the round ended wasn't recognised.",
  });
});

it("explains why the winner is unknown even when how the round ended is known", () => {
  const winnerUnavailable = "No winner was recorded.";
  expect(roundResult({
    ...round, end_reason: "explosion", winner_team_id: null, missing: { winner_team_id: winnerUnavailable },
  }, teams)).toMatchObject({
    label: "Winner unknown, spike exploded", title: winnerUnavailable,
  });
});

it("includes both missing reasons when neither the winner nor end reason was recorded", () => {
  const winnerUnavailable = "No winner was recorded.";
  expect(roundResult({
    ...round, winner_team_id: null, missing: { ...round.missing, winner_team_id: winnerUnavailable },
  }, teams)).toMatchObject({
    label: "Winner unknown, how it ended unavailable", title: `${winnerUnavailable} ${unavailable}`,
  });
});
