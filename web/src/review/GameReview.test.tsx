import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { GameReview } from "./GameReview";
import * as coach from "./useCoachTeam";

// Invented, partial practice game with one recorded round on each side of half-time.
const detail = {
  game: {
    ...inventedGame,
    teams: [
      { id: "a", name: "North", rounds_won: 13, missing: {} },
      { id: "b", name: "South", rounds_won: 4, missing: {} },
    ],
  },
  rounds: [12, 13].map((number) => ({
    number,
    started_at: `2030-01-01T${number}:00:00Z`,
    ended_at: `2030-01-01T${number}:01:30Z`,
    winner_team_id: "a",
    end_reason: null,
    teams: ["a", "b"].map((team_id) => ({
      team_id, side: (team_id === "a") === (number === 12) ? "attack" : "defense",
      credits: null, loadout_value: null, missing: {},
    })),
    missing: {},
  })),
  missing: {},
} satisfies components["schemas"]["GameDetail"];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function openReview(response: Response) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  render(
    <MemoryRouter initialEntries={["/library/games/invented"]}>
      <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

it("keeps the chosen round and time across every view, including keyboard navigation", async () => {
  const user = openReview(Response.json(detail));
  const first = await screen.findByRole("radio", { name: "Round 12, North" });
  const next = screen.getByRole("radio", { name: "Round 13, North" });
  expect(first).toBeChecked();
  expect(first.parentElement).toHaveAttribute("data-team", "coach");
  expect(next.parentElement).toHaveAttribute("data-team", "coach");
  expect(next.parentElement).toHaveAttribute("data-after-half", "true");
  const clock = screen.getByRole("slider", { name: "Time in round" });
  fireEvent.change(clock, { target: { value: 10 } });

  first.focus();
  await user.keyboard("{ArrowRight}");
  expect(next).toHaveFocus();
  expect(next).toBeChecked();
  expect(clock).toHaveValue("0");
  fireEvent.change(clock, { target: { value: 42 } });

  screen.getByRole("tab", { name: "Replay" }).focus();
  for (const name of ["Utility", "Stats", "Heatmap", "Evaluations", "Replay"]) {
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name, selected: true })).toHaveFocus();
    const panel = screen.getByRole("tabpanel", { name });
    expect(within(panel).getByRole("heading", { name: "Round 13" })).toBeVisible();
    expect(next).toBeChecked();
    expect(clock).toHaveValue("42");
  }
});

it("uses the chosen team's blue and leaves missing winners and times unknown", async () => {
  vi.spyOn(coach, "useCoachTeam").mockReturnValue("b");
  openReview(Response.json({
    ...detail,
    game: { ...detail.game, teams: detail.game.teams.map((team) => ({ ...team, rounds_won: null })) },
    rounds: [
      { ...detail.rounds[0], winner_team_id: null, started_at: null },
      detail.rounds[1],
    ],
  }));
  const unknown = await screen.findByRole("radio", { name: "Round 12, winner unknown" });
  expect(unknown.parentElement).not.toHaveAttribute("data-team");
  expect(screen.getByRole("radio", { name: "Round 13, North" }).parentElement)
    .toHaveAttribute("data-team", "opponent");
  const legend = within(screen.getByRole("list", { name: "Team colours" }));
  expect(legend.getByText("South").closest("li")).toHaveAttribute("data-team", "coach");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("? - ?");
  expect(screen.getByText("Round time unavailable")).toBeVisible();
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
});

it("shows the service error when the game is unavailable", async () => {
  openReview(Response.json({ detail: "Game not found." }, { status: 404 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Game not found.");
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});
