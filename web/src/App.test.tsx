import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { inventedGame } from "./api/fixtures";

afterEach(() => {
  cleanup();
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
  expect(team).toHaveAttribute("aria-current", "page");

  await user.click(library);
  expect(screen.getByRole("heading", { name: "Library" })).toBeInTheDocument();
  expect(library).toHaveAttribute("aria-current", "page");
  expect(team).not.toHaveAttribute("aria-current");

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

  await user.tab({ shift: true });
  expect(team).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("heading", { name: "My team" })).toBeInTheDocument();
});

it("opens Add a game from Library and keeps Library selected", async () => {
  const user = openApp("/library");

  await user.click(screen.getByRole("link", { name: /Add a game/ }));

  expect(screen.getByRole("heading", { name: "Add a game" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Library" })).toHaveAttribute("aria-current", "location");
});

it("opens a game card's review URL on Replay and keeps Library selected", async () => {
  const fetchGame = vi.fn(async (url: string) => {
    if (url === "/api/work/my-team") return Response.json({ team_id: "invented-team" });
    return Response.json({ game: inventedGame, rounds: null, missing: { rounds: "Round records unavailable." } });
  });
  vi.stubGlobal("fetch", fetchGame);
  openApp(`/library/games/${encodeURIComponent(inventedGame.id)}`);

  expect(await screen.findByRole("tab", { name: "Replay", selected: true })).toBeVisible();
  expect(fetchGame).toHaveBeenCalledWith(`/api/games/${encodeURIComponent(inventedGame.id)}`, {
    signal: expect.any(AbortSignal),
  });
  expect(screen.getByText("Round records unavailable.")).toBeVisible();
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
