import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { SessionContext } from "../auth/session";
import { LibraryPage } from "../games/GamePages";
import { coach, room, standIn } from "./data.testing";
import { readAgainEvery } from "./sharedGames";

vi.mock(import("../map"), async (importOriginal) => ({ ...await importOriginal(), mapImageUrl: vi.fn() }));

type Game = components["schemas"]["Game"];
const own: Game = { ...inventedGame, id: "invented.own", map: "Haven", source: "invented" };
const shared: Game = { ...inventedGame, id: "invented.shared", map: "Bind", source: "invented" };

function library(games: Game[]) {
  return {
    games: games.map((game) => ({ game, status: "Not started", missing: {} })), matching_games: games.length,
    total_games: games.length, teams: [], maps: [], unreadable: [], unreadable_games: 0,
  };
}

function openLibrary(source: "invented" | "local") {
  render(
    <MemoryRouter initialEntries={["/library"]}>
      <SessionContext.Provider value={{ coach, setCoach: () => {} }}>
        <LibraryPage sampleDataLoaded={source === "invented"} canAddGames={false} />
      </SessionContext.Provider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("puts a game someone shared first on the hosted site, with their bubble, opening in their copy", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  service.on("POST", "/library/games", library([own, shared]));
  service.on("GET", "/rooms", [
    room({ id: "room-mine", game_id: own.id }),
    room({ id: "room-theirs", game_id: shared.id, role: "view", owner: "Invented Owner", members: [] }),
  ]);
  service.on("GET", `/games/${shared.id}`, { game: shared, missing: {}, rounds: [] });
  service.on("GET", "/rooms/room-theirs/evaluation", {
    schema_version: 1, updated_at: "2030-01-01T00:00:00Z", status: "In progress", content: { title: "", blocks: [] },
  });
  openLibrary("invented");
  await screen.findByRole("link", { name: /Haven/ });
  const grid = screen.getByRole("list", { name: "Games" });
  const sharedCard = await within(grid).findByRole("link", { name: /shared by Invented Owner/ });
  const cards = within(grid).getAllByRole("link");
  expect(cards).toHaveLength(3);
  expect(cards[0]).toBe(sharedCard);
  expect(sharedCard).toHaveAttribute("href", `/library/games/${shared.id}?room=room-theirs`);
  expect(sharedCard).toHaveTextContent("Bind");
  expect(sharedCard).toHaveTextContent("Drafting");
  expect(within(sharedCard).getByText("I", { selector: "[aria-hidden='true']" })).toBeVisible();
  // The person's own shared game has no bubble: it is theirs.
  expect(within(grid).getAllByRole("link", { name: /shared by/ })).toHaveLength(1);
});

it("puts the bubble on the game's own card on the coach's own service", async () => {
  const service = standIn();
  const local = { ...shared, source: "local" as const };
  service.on("POST", "/library/games", library([{ ...own, source: "local" }, local]));
  service.on("GET", "/work/my-team", { detail: "No saved work here yet." }, 404);
  service.on("GET", "/rooms", [room({ id: "room-theirs", game_id: local.id, role: "edit", owner: "Invented Owner", members: [] })]);
  openLibrary("local");
  const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
  expect(card).toHaveAttribute("href", `/library/games/${local.id}`);
  expect(screen.getAllByRole("link")).toHaveLength(2);
});

it("asks for no shared games while nobody is signed in", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  service.on("POST", "/library/games", library([own]));
  render(
    <MemoryRouter initialEntries={["/library"]}>
      <LibraryPage sampleDataLoaded canAddGames={false} />
    </MemoryRouter>,
  );
  expect(await screen.findByRole("link", { name: /Haven/ })).toBeVisible();
  expect(service.called("GET", "/rooms")).toEqual([]);
});

describe("while the Library is open", () => {
  const local = { ...shared, source: "local" as const };
  const evaluation = (status: components["schemas"]["EvaluationStatus"]) => ({
    schema_version: 1, updated_at: "2030-01-01T00:00:00Z", status, content: { title: "", blocks: [] },
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });

  it("follows the evaluation of a shared game on its card as the other person goes on writing", async () => {
    const service = standIn();
    service.on("POST", "/library/games", { ...library([local]), games: [{ game: local, status: "Done", missing: {} }] });
    service.on("GET", "/work/my-team", { detail: "No saved work here yet." }, 404);
    service.on("GET", "/rooms", [room({ id: "room-theirs", game_id: local.id, role: "edit", owner: "Invented Owner", members: [] })]);
    let status = "Done";
    service.on("GET", "/work/evaluation-statuses", () => Response.json({ [local.id]: status }));
    openLibrary("local");
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    expect(card).toHaveTextContent("Locked in");

    status = "In progress";
    await act(async () => { vi.advanceTimersByTime(readAgainEvery); });
    await waitFor(() => expect(card).toHaveTextContent("Drafting"));
    expect(card).not.toHaveTextContent("Locked in");
  });

  it("follows a shared game's own card on the hosted site", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const service = standIn();
    service.on("POST", "/library/games", library([own]));
    service.on("GET", "/rooms", [room({ id: "room-theirs", game_id: shared.id, role: "view", owner: "Invented Owner", members: [] })]);
    service.on("GET", `/games/${shared.id}`, { game: shared, missing: {}, rounds: [] });
    let status: components["schemas"]["EvaluationStatus"] = "Done";
    service.on("GET", "/rooms/room-theirs/evaluation", () => Response.json(evaluation(status)));
    openLibrary("invented");
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    await waitFor(() => expect(card).toHaveTextContent("Locked in"));

    status = "In progress";
    await act(async () => { vi.advanceTimersByTime(readAgainEvery); });
    await waitFor(() => expect(card).toHaveTextContent("Drafting"));
  });

  it("reads nothing again while no game is shared", async () => {
    const service = standIn();
    service.on("POST", "/library/games", library([{ ...own, source: "local" }]));
    service.on("GET", "/work/my-team", { detail: "No saved work here yet." }, 404);
    service.on("GET", "/rooms", []);
    openLibrary("local");
    await screen.findByRole("link", { name: /Haven/ });
    await act(async () => { vi.advanceTimersByTime(readAgainEvery * 2); });
    expect(service.called("GET", "/work/evaluation-statuses")).toEqual([]);
  });
});
