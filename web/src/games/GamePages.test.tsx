import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LIBRARY_PAGE_SIZE, saveGameWork } from "../api/client";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { LibraryPage } from "./GamePages";
import { watchScrolling } from "./scrollWatch.testing";

type Game = components["schemas"]["Game"];
type LibraryQuery = components["schemas"]["LibraryQuery"];
type LibraryGames = components["schemas"]["LibraryGames"];

vi.mock(import("../map"), async (importOriginal) => ({ ...await importOriginal(), mapImageUrl: vi.fn() }));

// 60 invented games, newest first: two full pages and part of a third.
const games: Game[] = Array.from({ length: 60 }, (_, index) => ({
  ...inventedGame,
  id: `invented-${index}`,
  source: "local",
  map: index % 2 ? "Haven" : "Ascent",
  event: `Invented Cup ${index}`,
  started_at: new Date(Date.UTC(2030, 0, 60 - index, 12)).toISOString(),
}));

const libraryPath = "/api/library/games";
const fetchApi = vi.fn<typeof fetch>();
// Each Library request waits here until the test answers it.
let asked: { query: LibraryQuery; signal: AbortSignal; answered: boolean; answer: (response?: Response) => void }[] = [];

/** What the service answers: one page of the matching games, with counts over all of them. */
function libraryPage(query: LibraryQuery): LibraryGames {
  const words = (query.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const matches = games.filter((game) => words.every((word) => `${game.map} ${game.event}`.toLowerCase().includes(word)));
  if (query.order === "oldest") matches.reverse();
  return {
    games: matches.slice(query.offset, query.offset + (query.limit ?? matches.length)).map((game) => ({
      game, status: query.statuses?.[game.id] ?? "Not started", missing: {},
    })),
    matching_games: matches.length,
    total_games: games.length,
    teams: [],
    maps: ["Ascent", "Haven"],
    unreadable: [{ added: false, id: "invented-unreadable", reason: "The recorded final score could not be read.", missing: {} }],
    unreadable_games: 1,
  };
}

beforeEach(() => {
  asked = [];
  fetchApi.mockReset().mockImplementation((path, options) => {
    if (path === "/api/work/my-team") return Promise.resolve(Response.json({ detail: "No saved work here yet." }, { status: 404 }));
    if (path !== libraryPath) throw new Error(`Unexpected request: ${path}`);
    const query = JSON.parse(String(options?.body)) as LibraryQuery;
    const signal = options!.signal!;
    return new Promise<Response>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
      const request = {
        query, signal, answered: false,
        answer: (response = Response.json(libraryPage(query))) => {
          request.answered = true;
          resolve(response);
        },
      };
      asked.push(request);
    });
  });
  vi.stubGlobal("fetch", fetchApi);
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function openLibrary(canAddGames = true) {
  const user = userEvent.setup();
  render(<MemoryRouter><LibraryPage sampleDataLoaded={false} canAddGames={canAddGames} /></MemoryRouter>);
  return user;
}

/** Answers the newest request once it has been made, with what the service would say. */
async function answerLast(response?: Response) {
  const request = await waitFor(() => {
    const last = asked.at(-1);
    if (!last || last.answered) throw new Error("No new Library request yet.");
    return last;
  });
  await act(async () => request.answer(response));
  return request.query;
}

const cards = () => within(screen.getByRole("list", { name: "Games" })).queryAllByRole("link", { name: /Invented Cup/ });
const cardEvents = () => cards().map((card) => card.textContent?.match(/Invented Cup \d+/)?.[0]);

it("takes the saved team's side in a game Cloud9 didn't play, and Cloud9's where it did", async () => {
  const play = (id: string, [first, second]: [string, string]): Game => ({
    ...inventedGame, id, source: "local", event: `Invented Cup ${id}`,
    teams: [{ id: first, name: first, rounds_won: 13, missing: {} }, { id: second, name: second, rounds_won: 9, missing: {} }],
  });
  const own = play("1", ["Sentinels", "Paper Rex"]);
  const home = play("2", ["Paper Rex", "Cloud9"]);
  const other = fetchApi.getMockImplementation()!;
  fetchApi.mockImplementation((path, options) => path === "/api/work/my-team"
    ? Promise.resolve(Response.json({ team_id: "Paper Rex" })) : other(path, options));
  openLibrary();
  await answerLast(Response.json({
    ...libraryPage({ source: "local", search: "", order: "newest", offset: 0, limit: 2 }), matching_games: 2, total_games: 2,
    games: [own, home].map((game) => ({ game, status: "Not started", missing: {} })),
    teams: [...own.teams, home.teams[1]].map(({ id, name }) => ({ id, name, games: 1, missing: {} })),
  }));
  const shown = () => cards().map((card) => [card.querySelector(".game-outcome")?.textContent, card.querySelector(".game-score")?.getAttribute("title")]);
  await waitFor(() => expect(shown()).toEqual([
    ["Lost", "Rounds won in this game: Paper Rex 9, Sentinels 13"], ["Lost", "Rounds won in this game: Cloud9 9, Paper Rex 13"],
  ]));
});

it("asks for the first page only and counts every game from the service", async () => {
  openLibrary();
  expect(screen.getByText("Loading games")).toBeInTheDocument();

  expect(await answerLast()).toEqual({ source: "local", search: "", order: "newest", offset: 0, limit: LIBRARY_PAGE_SIZE });
  expect(await screen.findByText("60 games")).toHaveClass("library-count");
  expect(cards()).toHaveLength(LIBRARY_PAGE_SIZE);
  expect(cardEvents().slice(0, 2)).toEqual(["Invented Cup 0", "Invented Cup 1"]);
  // Add a game stays first, and the unreadable game is listed with the whole Library's count.
  const list = screen.getByRole("list", { name: "Games" });
  expect(list.firstElementChild).toHaveTextContent("Add a game");
  expect(screen.getByText("1 game couldn't be read")).toBeInTheDocument();
  expect(asked).toHaveLength(1);
});

it("loads the next page as the coach scrolls, with placeholders, a retry and the end of the list", async () => {
  const scrolling = watchScrolling();
  openLibrary();
  await answerLast();
  await screen.findAllByRole("link", { name: /Invented Cup/ });

  // Reaching the end twice while the next page loads asks for it once.
  await scrolling.reachEnd();
  await scrolling.reachEnd();
  expect(screen.getByText("Loading more games…")).toBeInTheDocument();
  expect(asked.map(({ query }) => query.offset)).toEqual([0, LIBRARY_PAGE_SIZE]);
  expect(await answerLast()).toEqual({ source: "local", search: "", order: "newest", offset: 24, limit: 24 });
  await waitFor(() => expect(cards()).toHaveLength(48));
  expect(cardEvents()[24]).toBe("Invented Cup 24");
  expect(screen.queryByText("Loading more games…")).not.toBeInTheDocument();
  // The count line stays the service's count, not the number of cards shown.
  expect(screen.getByText("60 games")).toBeInTheDocument();

  // A page that can't load says so, and trying again picks up where the list stopped.
  await scrolling.reachEnd();
  await answerLast(Response.json({ detail: "The Library can't be read." }, { status: 503 }));
  expect(await screen.findByText("The next games could not be loaded.")).toBeVisible();
  await scrolling.reachEnd();
  expect(asked).toHaveLength(3);
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect((await answerLast()).offset).toBe(48);
  await waitFor(() => expect(cards()).toHaveLength(60));
  expect(screen.getByText("All 60 games shown")).toBeVisible();
  await scrolling.reachEnd();
  expect(asked).toHaveLength(4);
  expect(scrolling.watching()).toBe(0);
});

it("starts again from the first page when the search, a filter or the sort changes", async () => {
  const scrolling = watchScrolling();
  const user = openLibrary();
  await answerLast();
  await screen.findAllByRole("link", { name: /Invented Cup/ });
  await scrolling.reachEnd();
  await answerLast();
  await waitFor(() => expect(cards()).toHaveLength(48));

  await user.click(screen.getByRole("button", { name: "Sort and filter" }));
  await user.click(screen.getByRole("button", { name: "Oldest first" }));
  expect(await answerLast()).toEqual({ source: "local", search: "", order: "oldest", offset: 0, limit: 24 });
  await waitFor(() => expect(cardEvents()[0]).toBe("Invented Cup 59"));
  expect(cards()).toHaveLength(24);
  await scrolling.reachEnd();
  expect(await answerLast()).toEqual({ source: "local", search: "", order: "oldest", offset: 24, limit: 24 });
  await waitFor(() => expect(cards()).toHaveLength(48));

  await user.click(screen.getAllByRole("button", { name: "Done" }).at(-1)!);
  // Pasted in one go: keys typed slower than the search's pause would ask for "have" first.
  await user.click(screen.getByRole("searchbox", { name: "Search games" }));
  await user.paste("haven");
  expect(await answerLast()).toEqual({ source: "local", search: "haven", order: "oldest", offset: 0, limit: 24 });
  expect(await screen.findByText("30 of 60 games")).toBeInTheDocument();
  expect(cards()).toHaveLength(24);
  expect(cardEvents()[0]).toBe("Invented Cup 59");
  await scrolling.reachEnd();
  expect(await answerLast()).toEqual({ source: "local", search: "haven", order: "oldest", offset: 24, limit: 24 });
  await waitFor(() => expect(cards()).toHaveLength(30));
  expect(screen.getByText("All 30 matching games shown")).toBeVisible();
});

it("never adds a page of an earlier search to the cards of the next one", async () => {
  const scrolling = watchScrolling();
  const user = openLibrary();
  await answerLast();
  await screen.findAllByRole("link", { name: /Invented Cup/ });
  await scrolling.reachEnd();
  const stale = asked.at(-1)!;
  expect(stale.query.offset).toBe(24);

  // The coach searches while the next page of the old list is on its way: that page is dropped.
  await user.type(screen.getByRole("searchbox", { name: "Search games" }), "haven");
  await waitFor(() => expect(stale.signal.aborted).toBe(true));
  expect(screen.queryByText("Loading more games…")).not.toBeInTheDocument();
  // The old cards stay on screen until the new answer is in, and ask for no more meanwhile.
  expect(cards()).toHaveLength(24);
  expect(screen.getByRole("list", { name: "Games" })).toHaveAttribute("aria-busy", "true");
  await scrolling.reachEnd();
  expect(asked.filter(({ query }) => query.search === "" && query.offset === 24)).toHaveLength(1);

  // Even a late answer to the old page is never shown.
  await act(async () => stale.answer());
  expect(await answerLast()).toMatchObject({ search: "haven", offset: 0 });
  await waitFor(() => expect(cards()).toHaveLength(24));
  expect(cardEvents().every((event) => Number(event?.split(" ").at(-1)) % 2 === 1)).toBe(true);
  expect(screen.getByText("30 of 60 games")).toBeInTheDocument();
});

it("sends the tab's evaluation statuses with every page on the hosted site", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  await saveGameWork("invented-30", "evaluation", {
    schema_version: 1,
    updated_at: "2030-01-01T12:00:00Z",
    content: { title: "Invented practice review", blocks: [] },
    status: "Done",
  });
  const scrolling = watchScrolling();
  openLibrary(false);
  const statuses = { "invented-30": "Done" };
  expect(await answerLast()).toMatchObject({ offset: 0, statuses });
  await screen.findAllByRole("link", { name: /Invented Cup/ });
  expect(screen.queryByRole("link", { name: /Add a game/ })).not.toBeInTheDocument();
  await scrolling.reachEnd();
  expect(await answerLast()).toMatchObject({ offset: 24, statuses });
  await waitFor(() => expect(cards()).toHaveLength(48));
  const [done, notStarted] = [cards()[30], cards()[31]];
  expect(done).toHaveTextContent("Invented Cup 30");
  expect(done).toHaveAttribute("data-locked");
  expect(done).toHaveTextContent("Locked in");
  // A game not started has no tag at all.
  expect(notStarted).not.toHaveAttribute("data-locked");
  expect(notStarted).not.toHaveTextContent(/Locked in|Drafting|Not started/);
});
