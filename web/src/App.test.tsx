import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { components } from "./api/schema";
import { App } from "./App";
import * as coachGames from "./games/useCoachGames";

type Game = components["schemas"]["Game"];

// Invented game, teams and result. The map name is public.
const inventedGame: Game = {
  id: "invented-game",
  source: "invented",
  map: "Ascent",
  started_at: "2026-09-10T12:00:00Z",
  event: "Invented Cup",
  stage: "Upper Bracket Quarter-finals",
  score_scope: "all rounds in this game",
  teams: [
    { id: "invented-blue", name: "The Extremely Long Practice Team Name", rounds_won: 13, missing: {} },
    { id: "invented-red", name: "Practice Red", rounds_won: 0, missing: {} },
  ],
  missing: {},
};

const fetchGames = vi.fn<typeof fetch>();

function respondWithGames(...games: Game[]) {
  fetchGames.mockImplementation(async () => Response.json(games));
}

beforeEach(() => {
  fetchGames.mockReset();
  respondWithGames();
  vi.stubGlobal("fetch", fetchGames);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openApp(path = "/", sampleDataLoaded = false) {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[path]}>
      <App sampleDataLoaded={sampleDataLoaded} />
    </MemoryRouter>,
  );
  return user;
}

it("opens My team by default and moves between both pages by mouse", async () => {
  const user = openApp();
  const team = screen.getByRole("link", { name: "My team" });
  const library = screen.getByRole("link", { name: "Library" });

  expect(screen.getByRole("heading", { name: "My team" })).toBeInTheDocument();
  expect(screen.getByText("No team chosen yet.")).toBeVisible();
  expect(fetchGames).not.toHaveBeenCalled();
  expect(team).toHaveAttribute("aria-current", "page");

  await user.click(library);
  expect(screen.getByRole("heading", { name: "Library" })).toBeInTheDocument();
  expect(library).toHaveAttribute("aria-current", "page");
  expect(team).not.toHaveAttribute("aria-current");

  expect(await screen.findByText("Your library is empty.")).toBeVisible();
  await user.click(team);
  expect(screen.getByRole("heading", { name: "My team" })).toBeInTheDocument();
  expect(team).toHaveAttribute("aria-current", "page");
});

it("tabs to both navigation links and opens them with Enter", async () => {
  const user = openApp("/my-team");
  const team = screen.getByRole("link", { name: "My team" });
  const library = screen.getByRole("link", { name: "Library" });

  await user.tab();
  expect(screen.getByRole("link", { name: "Skip to content" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("link", { name: "Team Scouter home" })).toHaveFocus();
  await user.tab();
  expect(team).toHaveFocus();
  await user.tab();
  expect(library).toHaveFocus();

  await user.keyboard("{Enter}");
  expect(screen.getByRole("heading", { name: "Library" })).toBeInTheDocument();
  await screen.findByText("Your library is empty.");

  await user.tab({ shift: true });
  expect(team).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("heading", { name: "My team" })).toBeInTheDocument();
});

it("loads a game card and opens its review with Enter", async () => {
  let finishRequest: (response: Response) => void = () => {};
  fetchGames.mockReturnValue(new Promise((resolve) => {
    finishRequest = resolve;
  }));
  const user = openApp("/library", true);

  expect(screen.getByRole("status")).toHaveTextContent("Loading games");
  expect(fetchGames).toHaveBeenCalledWith("/api/games", { signal: expect.any(AbortSignal) });

  finishRequest(Response.json([inventedGame]));
  const card = await screen.findByRole("link", { name: /The Extremely Long Practice Team Name/ });
  const content = within(card);
  expect(card).toHaveAttribute("href", "/library/games/invented-game");
  expect(content.getByText("10 Sept 2026")).toBeVisible();
  expect(content.getByText("Quarterfinals")).toBeVisible();
  expect(content.getByText("Rounds won in this game: 13 to 0")).toBeInTheDocument();
  expect(content.getByText("Not started")).toBeVisible();
  expect(content.queryByRole("button")).not.toBeInTheDocument();

  for (let step = 0; step < 6; step += 1) {
    await user.tab();
  }
  expect(card).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("heading", { name: "Game review" })).toBeInTheDocument();
});

it("shows missing information and replaces a failed map picture", async () => {
  respondWithGames({
    ...inventedGame,
    event: null,
    stage: null,
    started_at: null,
    teams: [],
    missing: { event: "Unknown", stage: "Unknown", started_at: "Unknown", teams: "Unknown" },
  });
  openApp("/library", true);

  const card = await screen.findByRole("link", { name: /Unknown team/ });
  const content = within(card);
  expect(content.getByText("Date unavailable")).toBeVisible();
  expect(content.getByText("Stage unavailable")).toBeVisible();
  expect(content.getByText("Rounds won in this game: unknown to unknown")).toBeInTheDocument();
  const art = content.getByAltText("");
  expect(art).toHaveAttribute("referrerpolicy", "no-referrer");
  fireEvent.error(art);
  expect(content.getByText("No map picture")).toBeVisible();
});

it("uses the same card and saved status on each page, filtering My team by team ID", async () => {
  const anotherGame: Game = {
    ...inventedGame,
    id: "invented-other",
    teams: [{ id: "invented-other-team", name: "Practice Green", rounds_won: null, missing: {} }],
  };
  respondWithGames(inventedGame, anotherGame);
  vi.spyOn(coachGames, "useCoachGames").mockReturnValue({
    coachTeamId: "invented-blue",
    statusForGame: (gameId) => gameId === inventedGame.id ? "Done" : "In progress",
  });
  const user = openApp("/my-team", true);

  const myTeamCard = await screen.findByRole("link", { name: /The Extremely Long Practice Team Name/ });
  expect(screen.queryByText("Practice Green")).not.toBeInTheDocument();
  expect(within(myTeamCard).getByText("Done")).toBeVisible();

  await user.click(screen.getByRole("link", { name: "Library" }));
  const libraryCard = await screen.findByRole("link", { name: /The Extremely Long Practice Team Name/ });
  expect(libraryCard.outerHTML).toBe(myTeamCard.outerHTML);
  expect(screen.getByRole("link", { name: /In progress.*Practice Green/ })).toBeVisible();
});

it("opens Add a game from Library and keeps Library selected", async () => {
  const user = openApp("/library");

  await user.click(screen.getByRole("link", { name: /Add a game/ }));

  expect(screen.getByRole("heading", { name: "Add a game" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Library" })).toHaveAttribute("aria-current", "location");
});

it("opens a Game review link directly", () => {
  openApp("/library/games/example");

  expect(screen.getByRole("heading", { name: "Game review" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Library" })).toHaveAttribute("aria-current", "location");
});

it.each([false, true])("shows the sample data note when sampleDataLoaded is %s", (loaded) => {
  openApp("/my-team", loaded);
  const note = screen.queryByText("Sample data, invented results");

  if (loaded) {
    expect(note).toBeVisible();
  } else {
    expect(note).not.toBeInTheDocument();
  }
});
