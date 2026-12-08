import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { GameReview } from "./GameReview";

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
});

function openReview(response: Response, myTeam = Response.json({ detail: "No saved work here yet." }, { status: 404 })) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/games/invented") return response;
    if (url === "/api/work/my-team") return myTeam;
    throw new Error(`Unexpected URL: ${url}`);
  }));
  render(
    <MemoryRouter initialEntries={["/library/games/invented"]}>
      <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

it("shows the teams in game order around their labelled score, with the map and date", async () => {
  openReview(Response.json(detail));
  const heading = await screen.findByRole("heading", { level: 1 });
  expect(heading).toHaveAccessibleName("North Rounds won 13 - 4 South");
  expect(within(heading).getByText("Rounds won")).toBeVisible();
  const header = within(screen.getByRole("banner"));
  expect(header.getByText("Ascent")).toBeVisible();
  expect(header.getByText("1 Jan 2030")).toHaveAttribute("datetime", detail.game.started_at);
});

it("keeps the chosen round and time across every view, including keyboard navigation", async () => {
  const user = openReview(Response.json(detail));
  const first = await screen.findByRole("radio", { name: "Round 12, North" });
  const next = screen.getByRole("radio", { name: "Round 13, North" });
  expect(first).toBeChecked();
  await waitFor(() => expect(first.parentElement).toHaveAttribute("data-team", "coach"));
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

it("uses the saved team's blue and leaves missing winners and times unknown", async () => {
  openReview(Response.json({
    ...detail,
    game: { ...detail.game, teams: detail.game.teams.map((team) => ({ ...team, rounds_won: null })) },
    rounds: [
      { ...detail.rounds[0], winner_team_id: null, started_at: null },
      detail.rounds[1],
    ],
  }), Response.json({ team_id: "b" }));
  const unknown = await screen.findByRole("radio", { name: "Round 12, winner unknown" });
  expect(unknown.parentElement).not.toHaveAttribute("data-team");
  await waitFor(() => expect(screen.getByRole("radio", { name: "Round 13, North" }).parentElement)
    .toHaveAttribute("data-team", "opponent"));
  const legend = within(screen.getByRole("list", { name: "Team colours" }));
  expect(legend.getByText("South")).toHaveAttribute("data-team", "coach");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("? - ?");
  expect(screen.getByText("Round time unavailable")).toBeVisible();
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
});

it("distinguishes both teams throughout the review when the saved team is not playing", async () => {
  openReview(Response.json({
    ...detail,
    rounds: [detail.rounds[0], { ...detail.rounds[1], winner_team_id: "b" }],
  }), Response.json({ team_id: "invented-third-team" }));
  const header = within(await screen.findByRole("heading", { level: 1 }));
  const legend = within(screen.getByRole("list", { name: "Team colours" }));
  for (const [name, colour, round] of [["North", "coach", 12], ["South", "opponent", 13]] as const) {
    const cell = screen.getByRole("radio", { name: `Round ${round}, ${name}` });
    await waitFor(() => expect(cell.parentElement).toHaveAttribute("data-team", colour));
    expect(header.getByText(name)).toHaveAttribute("data-team", colour);
    expect(legend.getByText(name)).toHaveAttribute("data-team", colour);
  }
});

it("reports a failed team lookup and still gives the two teams different colours", async () => {
  openReview(Response.json(detail), Response.json({ detail: "Storage unavailable." }, { status: 503 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your team colours.");
  const legend = within(screen.getByRole("list", { name: "Team colours" }));
  expect(legend.getByText("North")).toHaveAttribute("data-team", "coach");
  expect(legend.getByText("South")).toHaveAttribute("data-team", "opponent");
});

it("shows the service error when the game is unavailable", async () => {
  openReview(Response.json({ detail: "Game not found." }, { status: 404 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Game not found.");
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});
