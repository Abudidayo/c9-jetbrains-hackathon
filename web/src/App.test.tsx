import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveGameWork, saveMyTeam } from "./api/client";
import type { components } from "./api/schema";
import { App } from "./App";
import { inventedGame as apiInventedGame, inventedGameList } from "./api/fixtures";
import { mapImageUrl } from "./map";

type Game = components["schemas"]["Game"];
type GameList = components["schemas"]["GameList"];

vi.mock(import("./map"), async (importOriginal) => ({ ...await importOriginal(), mapImageUrl: vi.fn() }));

// Invented game, teams and result. The map name is public.
const inventedGame: Game = {
  ...apiInventedGame,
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

const fetchApi = vi.fn<typeof fetch>();
const replies = new Map<string, () => Response | Promise<Response>>();
const reviewPath = `/games/${encodeURIComponent(inventedGame.id)}`;

function respond(path: string, body: unknown, status = 200) {
  replies.set(`/api${path}`, () => Response.json(body, { status }));
}

function respondWithGames(games: Game[], unreadable: GameList["unreadable"] = []) {
  respond("/games", { games, unreadable } satisfies GameList);
}

beforeEach(() => {
  replies.clear();
  respond("/auth/session", { name: "Practice Coach", email: "coach@example.test" });
  respondWithGames([]);
  respond(reviewPath, {
    game: inventedGame,
    rounds: null,
    missing: { rounds: "Round records unavailable." },
  } satisfies components["schemas"]["GameDetail"]);
  respond("/work/my-team", { detail: "No saved work here yet." }, 404);
  respond("/work/evaluation-statuses", {});
  respond(`/work${reviewPath}/drawings`, { detail: "No saved work here yet." }, 404);
  vi.mocked(mapImageUrl).mockReset();
  fetchApi.mockReset().mockImplementation(async (path) => {
    const reply = replies.get(String(path));
    if (!reply) throw new Error(`Unexpected request: ${path}`);
    return reply();
  });
  vi.stubGlobal("fetch", fetchApi);
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function openApp(path = "/", sampleDataLoaded = false, hosted = false) {
  if (hosted) vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={[path]}>
      <App sampleDataLoaded={sampleDataLoaded} hosted={hosted} />
    </MemoryRouter>,
  );
  await screen.findByRole("banner");
  return user;
}

it("opens the invented game list with both notices on the hosted site", async () => {
  respondWithGames([inventedGame]);
  const user = await openApp("/", true, true);

  expect(screen.getByRole("heading", { name: "Library" })).toBeVisible();
  expect(await screen.findByRole("link", { name: /Practice Red/ })).toBeVisible();
  expect(screen.getByText("Sample data, invented results")).toBeVisible();
  expect(screen.queryByRole("link", { name: /Add a game/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();

  const notices = within(screen.getByRole("complementary", { name: "Demo notices" }));
  expect(notices.getByText("Changes you make here are temporary.")).toBeVisible();
  expect(notices.getByText(
    /Team Scouter was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games\. Riot Games does not endorse or sponsor this project\./,
  )).toBeVisible();

  await user.click(screen.getByRole("link", { name: /Practice Red/ }));
  expect(screen.getByRole("complementary", { name: "Demo notices" })).toBeVisible();
});

it("keeps the hosted notices out of the local invented demo", async () => {
  respondWithGames([inventedGame]);
  await openApp("/library", true);

  expect(await screen.findByRole("link", { name: /Practice Red/ })).toBeVisible();
  expect(screen.queryByRole("complementary", { name: "Demo notices" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Add a game/ })).toBeVisible();
});

it("shows the hosted tab's work while moving between Library and My team without using the work API", async () => {
  respondWithGames([inventedGame]);
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  await saveMyTeam({ team_id: "invented-blue" });
  await saveGameWork(inventedGame.id, "evaluation", {
    schema_version: 1,
    updated_at: "2026-01-01T12:00:00Z",
    content: ["Invented practice review"],
    status: "Done",
  });
  const user = await openApp("/", true, true);

  expect(await screen.findByText("Done")).toBeVisible();
  await user.click(screen.getByRole("link", { name: "My team" }));
  expect(await screen.findByText("Done")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(fetchApi.mock.calls.map(([path]) => path)).toEqual(["/api/games", "/api/games"]);
});

it("returns to Library when a visitor opens the hosted add-game URL", async () => {
  await openApp("/library/add", true, true);

  expect(screen.getByRole("heading", { name: "Library" })).toBeVisible();
  expect(await screen.findByText("Your library is empty.")).toBeVisible();
});

it("opens My team by default and moves between both pages by mouse", async () => {
  const user = await openApp();
  const team = screen.getByRole("link", { name: "My team" });
  const library = screen.getByRole("link", { name: "Library" });

  expect(await screen.findByRole("heading", { name: "My team" })).toBeInTheDocument();
  expect(screen.queryByRole("complementary", { name: "Demo notices" })).not.toBeInTheDocument();
  expect(await screen.findByText("No team chosen yet.")).toBeVisible();
  expect(fetchApi.mock.calls.map(([path]) => path)).toEqual(["/api/auth/session", "/api/work/my-team"]);
  expect(team).toHaveAttribute("aria-current", "page");

  await user.click(library);
  expect(screen.getByRole("heading", { name: "Library" })).toBeInTheDocument();
  expect(library).toHaveAttribute("aria-current", "page");
  expect(team).not.toHaveAttribute("aria-current");

  expect(await screen.findByText("Your library is empty.")).toBeVisible();
  await user.click(team);
  expect(screen.getByRole("heading", { name: "My team" })).toBeInTheDocument();
  expect(team).toHaveAttribute("aria-current", "page");
  await screen.findByText("No team chosen yet.");
});

it("tabs to both navigation links and opens them with Enter", async () => {
  const user = await openApp("/my-team");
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
  await screen.findByText("No team chosen yet.");
});

it("loads a game card and opens its review with Enter", async () => {
  let finishRequest: (response: Response) => void = () => {};
  const games = new Promise<Response>((resolve) => {
    finishRequest = resolve;
  });
  replies.set("/api/games", () => games);
  const user = await openApp("/library", true);

  expect(screen.getByRole("status")).toHaveTextContent("Loading games");
  expect(fetchApi).toHaveBeenCalledWith("/api/games", { signal: expect.any(AbortSignal) });

  finishRequest(Response.json({ games: [inventedGame], unreadable: [] } satisfies GameList));
  const card = await screen.findByRole("link", { name: /The Extremely Long Practice Team Name/ });
  const content = within(card);
  expect(card).toHaveAttribute("href", `/library${reviewPath}`);
  expect(content.getByText("10 Sept 2026")).toBeVisible();
  expect(content.getByText("Quarterfinals")).toBeVisible();
  expect(content.getByText("Rounds won", { exact: true })).toBeVisible();
  expect(content.getByText("Rounds won in this game: 13 to 0")).toBeInTheDocument();
  expect(content.getByText("No map picture")).toBeVisible();
  expect(card.querySelector("img")).toBeNull();
  expect(content.getByText("Not started")).toBeVisible();
  expect(content.queryByRole("button")).not.toBeInTheDocument();

  for (let step = 0; step < 7; step += 1) {
    await user.tab();
  }
  expect(card).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("tab", { name: "Replay", selected: true })).toBeVisible();
});

it("opens the selected game's review frame on Replay when a Library card is clicked", async () => {
  respondWithGames([inventedGame]);
  const user = await openApp("/library", true);

  await user.click(await screen.findByRole("link", { name: /Long Practice Team/ }));

  expect(await screen.findByRole("tab", { name: "Replay", selected: true })).toBeVisible();
  expect(screen.getByRole("tabpanel", { name: "Replay" })).toBeVisible();
  // The match takes the page name's place in the app's top bar.
  const topBar = within(screen.getByRole("banner"));
  expect(topBar.getByRole("heading", { level: 1, name: /Long Practice Team/ })).toBeVisible();
  expect(topBar.queryByText("Game review")).not.toBeInTheDocument();
  expect(fetchApi).toHaveBeenCalledWith(`/api${reviewPath}`, { signal: expect.any(AbortSignal) });
  expect(screen.getByRole("link", { name: "Library" })).toHaveAttribute("aria-current", "location");
});

// jsdom does no layout, so the top bar's room and the match's width are given. `room` is the slot's width and `needs`
// the width the match takes beside the logo's divider.
function stubLayout(room: { current: number }, needs: number) {
  const observers = new Set<() => void>();
  const isSlot = (element: Element) => element.classList.contains("app-header-context");
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: () => void) {}
    // Only the observers on the top bar's slot are woken: others, such as the map's, are not part of this.
    observe(target: Element) { if (isSlot(target)) observers.add(this.callback); }
    disconnect() { observers.delete(this.callback); }
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return isSlot(this) ? room.current : 0;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    // The match sits after the slot's divider, 17px in. Only the slot and the match are given a size.
    const [left, width] = isSlot(this) ? [0, room.current] : this.classList.contains("review-match") ? [17, needs] : [0, 0];
    return { left, right: left + width, width, x: left, y: 0, top: 0, bottom: 0, height: 0, toJSON: () => ({}) };
  });
  return () => act(() => observers.forEach((callback) => callback()));
}

it("keeps the match out of the navigation: in the top bar while it fits, above the tabs when it does not", async () => {
  const room = { current: 900 };
  const resize = stubLayout(room, 600);
  respondWithGames([inventedGame]);
  const user = await openApp("/library", true);
  const topBar = () => within(document.querySelector<HTMLElement>(".app-header")!);

  await user.click(await screen.findByRole("link", { name: /Long Practice Team/ }));

  const heading = await screen.findByRole("heading", { level: 1, name: /Long Practice Team/ });
  expect(topBar().getByRole("heading", { level: 1 })).toBe(heading);
  expect(heading.closest(".review-match-bar")).toBeNull();

  // The top bar loses room, so the match heads the review instead.
  room.current = 500;
  resize();
  expect(topBar().queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1 }).closest(".review-match-bar")).not.toBeNull();
  expect(screen.getByText("Rounds unknown")).toBeVisible();

  // Still too little room, one pixel short of what it needs: it stays above the tabs.
  room.current = 616;
  resize();
  expect(topBar().queryByRole("heading", { level: 1 })).not.toBeInTheDocument();

  // Room for the width it needed: back in the top bar.
  room.current = 617;
  resize();
  expect(topBar().getByRole("heading", { level: 1 })).toBeVisible();
});

it("uses the installed card artwork and falls back when the picture fails", async () => {
  const path = "/assets/invented-ascent-card.png";
  vi.mocked(mapImageUrl).mockReturnValue(path);
  respondWithGames([inventedGame]);
  await openApp("/library", true);

  const card = await screen.findByRole("link", { name: /Long Practice Team/ });
  const content = within(card);
  const picture = content.getByRole("presentation");
  expect(mapImageUrl).toHaveBeenCalledWith("Ascent", "card");
  expect(picture).toHaveAttribute("src", path);
  fireEvent.error(picture);
  expect(content.getByText("No map picture")).toBeVisible();
  expect(card.querySelector("img")).toBeNull();
});

it("shows readable cards alongside a disclosure of the unreadable games", async () => {
  respondWithGames([{ ...inventedGame, source: "local" }], [
    ...inventedGameList.unreadable,
    { added: true, id: null, reason: "No game number was recorded.", missing: { id: "Unknown" } },
  ]);
  const user = await openApp("/library");

  expect(await screen.findByRole("link", { name: /Long Practice Team/ })).toBeVisible();
  const summary = screen.getByText("2 games couldn't be read");
  expect(summary).toBeVisible();
  const details = summary.closest("details");
  expect(details).not.toHaveAttribute("open");

  await user.click(summary);
  expect(details).toHaveAttribute("open");
  expect(screen.getByText(/Game invented-other-game - The recorded final score/)).toBeVisible();
  expect(screen.getByText("No game number was recorded.")).toBeVisible();
});

it("shows the unreadable count when there are no readable games", async () => {
  respondWithGames([], inventedGameList.unreadable);
  await openApp("/library");

  expect(await screen.findByText("1 game couldn't be read")).toBeVisible();
  expect(screen.queryByText("Your library is empty.")).not.toBeInTheDocument();
});

it("shows missing information as missing", async () => {
  respondWithGames([{
    ...inventedGame,
    event: null,
    stage: null,
    started_at: null,
    teams: [],
    missing: { event: "Unknown", stage: "Unknown", started_at: "Unknown", teams: "Unknown" },
  }]);
  await openApp("/library", true);

  const card = await screen.findByRole("link", { name: /Unknown team/ });
  const content = within(card);
  expect(content.getByText("Date unavailable")).toBeVisible();
  expect(content.getByText("Stage unavailable")).toBeVisible();
  expect(content.getByText("Rounds won in this game: unknown to unknown")).toBeInTheDocument();
});

it.each([
  ["Upper Bracket Quarter-finals", "Quarterfinals"],
  ["Lower Bracket Semi-finals", "Semifinals"],
])("shows the short label and exposes the full stage for %s", async (recorded, short) => {
  respondWithGames([{ ...inventedGame, stage: recorded }]);
  await openApp("/library", true);

  const card = await screen.findByRole("link", { name: /Long Practice Team/ });
  const stage = within(card).getByRole("group", { name: `Stage: ${recorded}` });
  expect(stage).toHaveAttribute("title", recorded);
  expect(within(stage).getByText(short)).toBeVisible();
  expect(card).toHaveAccessibleName(new RegExp(`Stage: ${recorded}`));
});

it("preserves a recorded stage outside the usual labels", async () => {
  respondWithGames([{ ...inventedGame, stage: "Final" }]);
  await openApp("/library", true);

  expect(await screen.findByText("Final")).toBeVisible();
  expect(screen.queryByText("Stage unavailable")).not.toBeInTheDocument();
});

it("leaves the normal Library empty when the API only returns an invented game", async () => {
  respondWithGames([inventedGame]);
  await openApp("/library");

  expect(await screen.findByText("Your library is empty.")).toBeVisible();
  expect(screen.queryByText("Ascent")).not.toBeInTheDocument();
});

it("labels the demo and shows only invented games in it", async () => {
  respondWithGames([inventedGame, { ...inventedGame, id: "invented-local-test", source: "local", map: "Haven" }]);
  await openApp("/library", true);

  expect(await screen.findByText("Ascent")).toBeVisible();
  expect(screen.getByText("Sample data, invented results")).toBeVisible();
  expect(screen.queryByText("Haven")).not.toBeInTheDocument();
});

it("uses the same card and saved status on each page, filtering My team by team ID", async () => {
  const anotherGame: Game = {
    ...inventedGame,
    id: "invented-other",
    teams: [{ id: "invented-other-team", name: "Practice Green", rounds_won: null, missing: {} }],
  };
  respondWithGames([inventedGame, anotherGame]);
  respond("/work/my-team", { team_id: "invented-blue" });
  respond("/work/evaluation-statuses", { [inventedGame.id]: "Done", [anotherGame.id]: "In progress" });
  const user = await openApp("/my-team", true);

  const myTeamCard = await screen.findByRole("link", { name: /The Extremely Long Practice Team Name/ });
  expect(screen.queryByText("Practice Green")).not.toBeInTheDocument();
  expect(within(myTeamCard).getByText("Done")).toBeVisible();

  await user.click(screen.getByRole("link", { name: "Library" }));
  const libraryCard = await screen.findByRole("link", { name: /The Extremely Long Practice Team Name/ });
  expect(libraryCard.outerHTML).toBe(myTeamCard.outerHTML);
  expect(screen.getByRole("link", { name: /In progress.*Practice Green/ })).toBeVisible();

  await user.click(libraryCard);
  respond("/work/evaluation-statuses", { [inventedGame.id]: "In progress" });
  await user.click(screen.getByRole("link", { name: "Library" }));
  expect(await screen.findByRole("link", { name: /In progress.*Long Practice Team/ })).toBeVisible();
});

it("keeps the Library card when the status request fails", async () => {
  respondWithGames([{ ...inventedGame, source: "local" }]);
  respond("/work/evaluation-statuses", { detail: "The saved work could not be read." }, 503);
  await openApp("/library");

  const card = await screen.findByRole("link", { name: /Long Practice Team/ });
  expect(within(card).getByText("Status unavailable")).toBeVisible();
  expect(within(card).queryByText("Not started")).not.toBeInTheDocument();
});

it("opens Add a game from Library and keeps Library selected", async () => {
  const user = await openApp("/library");

  await user.click(screen.getByRole("link", { name: /Add a game/ }));

  expect(screen.getByRole("heading", { name: "Add a game" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Library" })).toHaveAttribute("aria-current", "location");
});

it("opens a game card's review URL on Replay and keeps Library selected", async () => {
  await openApp(`/library${reviewPath}`);

  expect(await screen.findByRole("tab", { name: "Replay", selected: true })).toBeVisible();
  expect(fetchApi).toHaveBeenCalledWith(`/api${reviewPath}`, {
    signal: expect.any(AbortSignal),
  });
  expect(screen.getByText("Round records unavailable.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Library" })).toHaveAttribute("aria-current", "location");
});

it.each([false, true])("shows the sample data note when sampleDataLoaded is %s", async (loaded) => {
  await openApp("/my-team", loaded);
  await screen.findByText("No team chosen yet.");
  const note = screen.queryByText("Sample data, invented results");

  if (loaded) {
    expect(note).toBeVisible();
  } else {
    expect(note).not.toBeInTheDocument();
  }
});
