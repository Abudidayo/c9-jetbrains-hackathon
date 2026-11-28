import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { makeMatch, sampleMatch } from "@/import/testSupport";
import { useAppStore } from "@/store";
import { MatchSummary } from "./MatchSummary";

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe("MatchSummary", () => {
  it("shows the Synthetic sample badge and no source label for a synthetic fixture", () => {
    useAppStore.getState().setMatch(sampleMatch());
    render(<MatchSummary />);
    expect(screen.getByTestId("synthetic-badge")).toHaveTextContent("Synthetic sample");
    expect(screen.queryByTestId("match-source")).toBeNull();
    expect(screen.getByTestId("match-rounds")).toHaveTextContent("3 rounds");
  });

  it("shows a neutral 'Imported file' label and no badge for an imported match", () => {
    useAppStore.getState().setMatch(makeMatch({ teams: ["Cloud9", "Sentinels"] }));
    render(<MatchSummary />);
    expect(screen.queryByTestId("synthetic-badge")).toBeNull();
    expect(screen.getByTestId("match-source")).toHaveTextContent("Imported file");
    expect(screen.getByTestId("match-teams")).toHaveTextContent("Cloud9vsSentinels");
  });

  it("says 'Replay' for a replay-sourced match", () => {
    const match = makeMatch();
    match.source.kind = "vrf";
    useAppStore.getState().setMatch(match);
    render(<MatchSummary />);
    expect(screen.getByTestId("match-source")).toHaveTextContent("Replay");
  });

  it("falls back to Team 1 / Team 2 for teams without a name", () => {
    useAppStore.getState().setMatch(makeMatch({ teams: ["", ""] }));
    render(<MatchSummary />);
    expect(screen.getByTestId("match-teams")).toHaveTextContent("Team 1vsTeam 2");
  });

  it("shows the round count for one round in the singular", () => {
    const match = makeMatch();
    match.rounds = match.rounds.slice(0, 1);
    useAppStore.getState().setMatch(match);
    render(<MatchSummary />);
    expect(screen.getByTestId("match-rounds")).toHaveTextContent("1 round");
  });
});
