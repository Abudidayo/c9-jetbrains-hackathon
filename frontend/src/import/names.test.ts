import { describe, expect, it } from "vitest";
import { hasUnnamedPlayers, playerDisplayName, teamDisplayName, teamNames } from "./names";
import { sourceLabel } from "./sourceLabel";
import { sampleMatch } from "./testSupport";

describe("player names", () => {
  it("uses the name when there is one", () => {
    expect(playerDisplayName({ name: " Ace ", agent: { name: "Jett" } }, 2)).toBe("Ace");
  });

  it("falls back to the seat and the agent when the name is null or empty", () => {
    expect(playerDisplayName({ name: null, agent: { name: "Jett" } }, 2)).toBe("Player 3 (Jett)");
    expect(playerDisplayName({ name: "", agent: { name: "Jett" } }, 0)).toBe("Player 1 (Jett)");
    expect(playerDisplayName({ name: "   ", agent: { name: "Sova" } }, 9)).toBe("Player 10 (Sova)");
  });

  it("falls back to the seat alone when the agent is unknown too", () => {
    expect(playerDisplayName({ name: null, agent: null }, 4)).toBe("Player 5");
    expect(playerDisplayName({}, 0)).toBe("Player 1");
  });

  it("knows when a match has players without names", () => {
    const match = sampleMatch();
    expect(hasUnnamedPlayers(match.players)).toBe(false);
    const first = match.players[0];
    if (first) first.name = "";
    expect(hasUnnamedPlayers(match.players)).toBe(true);
  });
});

describe("team names", () => {
  it("uses the name, else Team 1 / Team 2", () => {
    expect(teamDisplayName({ name: "Cloud9" }, 0)).toBe("Cloud9");
    expect(teamDisplayName({ name: "" }, 0)).toBe("Team 1");
    expect(teamDisplayName({ name: null }, 1)).toBe("Team 2");
  });

  it("names both teams of a match", () => {
    expect(teamNames(sampleMatch().teams)).toEqual(["Team Alpha", "Team Beta"]);
    expect(teamNames([])).toEqual(["Team 1", "Team 2"]);
  });
});

describe("source label", () => {
  it("has no label for a synthetic fixture (it has its own badge)", () => {
    expect(sourceLabel({ synthetic: true, source: { kind: "synthetic" } })).toBeNull();
  });

  it("is neutral for everything else", () => {
    expect(sourceLabel({ synthetic: false, source: { kind: "synthetic" } })).toBe("Imported file");
    expect(sourceLabel({ synthetic: false, source: { kind: "manual" } })).toBe("Imported file");
    expect(sourceLabel({ synthetic: false, source: { kind: "vrf" } })).toBe("Replay");
    expect(sourceLabel({ synthetic: false, source: { kind: "grid" } })).toBe("GRID data");
  });
});
