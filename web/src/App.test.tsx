import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LIBRARY_PAGE_SIZE, saveGameWork, saveMyTeam } from "./api/client";
import type { components } from "./api/schema";
import { App } from "./App";
import { hostedStartGame } from "./hostedStart";
import { inventedGame as apiInventedGame, inventedGameList } from "./api/fixtures";
import { agentPortraitUrl, mapImageUrl } from "./map";
import { watchScrolling } from "./games/scrollWatch.testing";

type Game = components["schemas"]["Game"];
type GameList = components["schemas"]["GameList"];
type LibraryQuery = components["schemas"]["LibraryQuery"];
type LibraryGames = components["schemas"]["LibraryGames"];

vi.mock(import("./map"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, agentPortraitUrl: vi.fn(actual.agentPortraitUrl), mapImageUrl: vi.fn() };
});
// Installed logos for two real teams. The other tests' teams are invented, so they keep their initials.
vi.mock(import("./teams/installedLogos"), () => ({
  installedTeamLogos: { "188": "/logos/cloud9.png", "474": "/logos/team-liquid.png" },
}));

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
const replies = new Map<string, (options?: RequestInit) => Response | Promise<Response>>();
const libraryPath = "/api/library/games";
let libraryStatuses: LibraryQuery["statuses"];
const reviewPath = `/games/${encodeURIComponent(inventedGame.id)}`;

function respond(path: string, body: unknown, status = 200) {
  replies.set(`/api${path}`, () => Response.json(body, { status }));
}

function respondWithGames(games: Game[], unreadable: GameList["unreadable"] = []) {
  replies.set(libraryPath, (options) => {
    const query = JSON.parse(String(options?.body)) as LibraryQuery;
    const selected = games.filter((game) => game.source === query.source);
    return Response.json(libraryResult(selected, query.statuses ?? libraryStatuses, unreadable));
  });
}

function libraryResult(
  games: Game[],
  statuses: NonNullable<LibraryQuery["statuses"]> | null = {},
  unreadable: GameList["unreadable"] = [],
): LibraryGames {
  return {
    games: games.map((game): LibraryGames["games"][number] => ({
      game,
      status: statuses === null ? null : (statuses[game.id] ?? "Not started"),
      missing: statuses === null ? { status: "The saved evaluation could not be read." } : {},
    })),
    unreadable,
    unreadable_games: unreadable.length,
    matching_games: games.length,
    total_games: games.length,
    teams: [],
    maps: [],
  };
}

// The Library asks for the first page of each search: the later pages are tested in GamePages.test.tsx.
function expectLibraryQuery(query: Omit<LibraryQuery, "offset" | "limit">) {
  expect(fetchApi).toHaveBeenLastCalledWith(libraryPath, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: expect.any(String),
    signal: expect.any(AbortSignal),
  });
  expect(JSON.parse(String(fetchApi.mock.lastCall?.[1]?.body))).toEqual({ ...query, offset: 0, limit: LIBRARY_PAGE_SIZE });
}

type TeamOverview = components["schemas"]["TeamOverview"];
type TeamGames = components["schemas"]["TeamGames"];
type LibraryTeam = components["schemas"]["LibraryTeam"];

const [blue, red] = inventedGame.teams.map(({ id, name, missing }) => ({ id, name, missing }));
const green = { id: "invented-green", name: "Practice Green", missing: {} } satisfies LibraryTeam;

function teamOverview(team: LibraryTeam, games: TeamGames["games"] = []): TeamOverview {
  const hasGames = games.length > 0;
  return {
    team,
    record: {
      wins: hasGames ? 1 : null,
      losses: hasGames ? 0 : null,
      scored_games: games.length,
      missing: hasGames ? {} : { wins: "No scores.", losses: "No scores." },
    },
    recent: {
      games: null, shown_games: 0, dated_games: 0, undated_games: games.length, total_games: games.length,
      missing: { games: "No dates." },
    },
    players: hasGames ? [{
      id: "invented-player", name: "Practice Player", main_agent: "Jett",
      agents: [{ agent: "Jett", games: 1 }], games_with_agent: 1, observed_games: 1,
      kd: { ratio: 2, kills: 2, deaths: 1, games: 1, missing: {} }, missing: {},
    }] : null,
    games_with_players: hasGames ? 1 : 0,
    games_checked: games.length,
    games_unreadable: 0,
    opponents: hasGames ? [{ ...red, games: 1 }, { ...green, games: 1 }] : [],
    maps: hasGames ? ["Ascent", "Haven"] : [],
    game_list: { games, matching_games: games.length, total_games: games.length },
    missing: hasGames ? {} : { players: "No players could be read from this team's games." },
  };
}

function respondWithTeams(teams: LibraryTeam[], source = "invented") {
  respond(`/teams?source=${source}`, { teams } satisfies components["schemas"]["TeamDirectory"]);
}

function respondWithTeam(overview: TeamOverview, source = "invented") {
  const path = `/teams/overview?${new URLSearchParams({ team_id: overview.team.id, source })}`;
  respond(path + "&limit=12&include_players=false", overview);
  respond(path + "&limit=0", overview);
}

const blueGame = { game: inventedGame, outcome: "win", missing: {} } satisfies TeamGames["games"][number];

beforeEach(() => {
  replies.clear();
  libraryStatuses = {};
  respond("/auth/session", { name: "Practice Coach", email: "coach@example.test" });
  respondWithGames([]);
  respondWithTeams([]);
  respondWithTeams([], "local");
  respond(reviewPath, {
    game: inventedGame,
    rounds: null,
    missing: { rounds: "Round records unavailable." },
  } satisfies components["schemas"]["GameDetail"]);
  respond("/work/my-team", { detail: "No saved work here yet." }, 404);
  respond("/work/evaluation-statuses", {});
  respond(`/work${reviewPath}/drawings`, { detail: "No saved work here yet." }, 404);
  vi.mocked(agentPortraitUrl).mockReset();
  vi.mocked(mapImageUrl).mockReset();
  fetchApi.mockReset().mockImplementation(async (path, options) => {
    const reply = replies.get(String(path));
    if (!reply) throw new Error(`Unexpected request: ${path}`);
    return reply(options);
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

async function cardOpponents(part = ".game-team-label") {
  const cards = within(await screen.findByRole("list", { name: "Games" })).getAllByRole("link");
  return cards.map((card) => card.querySelector(`.game-team:last-child ${part}`)?.textContent);
}

it("opens the invented full match on the hosted site", async () => {
  await openApp("/", true, true);

  await waitFor(() => expect(fetchApi.mock.calls.map(([path]) => path)).toContain(`/api/games/${hostedStartGame}`));
  expect(screen.queryByRole("heading", { name: "Library" })).not.toBeInTheDocument();
  expect(screen.getByRole("complementary", { name: "Demo notices" })).toBeVisible();
});

it("opens the invented game list with both notices on the hosted site", async () => {
  respondWithGames([inventedGame]);
  const user = await openApp("/library", true, true);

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
  expect(screen.queryByRole("link", { name: /Add a game/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Add a game/ })).not.toBeInTheDocument();
  expect(screen.queryByText(/Every game/)).not.toBeInTheDocument();
});

it("shows the hosted tab's work while moving between Library and My team without using the work API", async () => {
  respondWithGames([inventedGame]);
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  await saveMyTeam({ team_id: "invented-blue" });
  await saveGameWork(inventedGame.id, "evaluation", {
    schema_version: 1,
    updated_at: "2026-01-01T12:00:00Z",
    content: { title: "Invented practice review", blocks: [] },
    status: "Done",
  });
  const user = await openApp("/library", true, true);

  expect(await screen.findByText("Done")).toBeVisible();
  expectLibraryQuery({ source: "invented", search: "", order: "newest", statuses: { [inventedGame.id]: "Done" } });
  await user.click(screen.getByRole("button", { name: "Sort and filter" }));
  await user.click(within(screen.getByRole("group", { name: "Evaluation" })).getByRole("button", { name: "Done" }));
  expect(await screen.findByRole("link", { name: /Done.*Practice Red/ })).toBeVisible();
  expectLibraryQuery({
    source: "invented", search: "", order: "newest", evaluation: "Done", statuses: { [inventedGame.id]: "Done" },
  });
  await user.click(screen.getByRole("link", { name: "My team" }));
  expect(await screen.findByText("Done")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(fetchApi.mock.calls.map(([path]) => path)).toEqual([
    libraryPath, libraryPath, "/api/teams?source=invented",
    "/api/teams/overview?team_id=invented-blue&source=invented&limit=12&include_players=false",
    "/api/teams/overview?team_id=invented-blue&source=invented&limit=0",
  ]);
});

it("shows no unlabelled sample on either page of a hosted site without the sample data setting", async () => {
  respondWithGames([inventedGame]);
  respondWithTeam(teamOverview(blue), "local");
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  await saveMyTeam({ team_id: blue.id });
  const user = await openApp("/library", false, true);
  expect(await screen.findByText("No games in the Library yet.")).toBeVisible();
  await user.click(screen.getByRole("link", { name: "My team" }));
  expect(await screen.findByText("No games for your team yet.")).toBeVisible();
});

it.each([true, false])("returns to Library from the sample add-game URL (hosted: %s)", async (hosted) => {
  await openApp("/library/add", true, hosted);

  expect(await screen.findByRole("heading", { name: "Library" })).toBeVisible();
  expect(await screen.findByText("No games in the Library yet.")).toBeVisible();
  expect(screen.queryByRole("link", { name: /Add a game/ })).not.toBeInTheDocument();
  expect(screen.queryByText(/this computer/)).not.toBeInTheDocument();
});

it("opens My team by default and moves between both pages by mouse", async () => {
  const user = await openApp();
  const team = screen.getByRole("link", { name: "My team" });
  const library = screen.getByRole("link", { name: "Library" });

  expect(await screen.findByRole("heading", { name: "My team" })).toBeInTheDocument();
  expect(screen.queryByRole("complementary", { name: "Demo notices" })).not.toBeInTheDocument();
  expect(await screen.findByText("No teams in your Library yet.")).toBeVisible();
  expect(fetchApi.mock.calls.map(([path]) => path)).toEqual([
    "/api/auth/session", "/api/teams?source=local", "/api/work/my-team",
  ]);
  expect(team).toHaveAttribute("aria-current", "page");

  await user.click(library);
  expect(screen.getByRole("heading", { name: "Library" })).toBeInTheDocument();
  expect(library).toHaveAttribute("aria-current", "page");
  expect(team).not.toHaveAttribute("aria-current");

  expect(await screen.findByText("No games on this computer yet.")).toHaveAttribute("role", "status");
  await user.click(team);
  expect(screen.getByRole("heading", { name: "My team" })).toBeInTheDocument();
  expect(team).toHaveAttribute("aria-current", "page");
  await screen.findByText("No teams in your Library yet.");
});

it("reports a team overview it can't read instead of breaking My team", async () => {
  respondWithTeams([blue, red], "local");
  respond("/work/my-team", { team_id: blue.id });
  // A games list where the overview should be.
  respond(`/teams/overview?${new URLSearchParams({ team_id: blue.id, source: "local" })}&limit=12&include_players=false`, {
    games: [], matching_games: 0, total_games: 0,
  });

  await openApp("/");
  expect(await screen.findByRole("alert")).toHaveTextContent("The match service returned an unreadable response.");
  expect(screen.queryByRole("heading", { name: "Choose your team" })).not.toBeInTheDocument();
});

it("reports a plain saved-team 404 on My team without asking the coach to choose again", async () => {
  respondWithTeams([blue, red], "local");
  replies.set("/api/work/my-team", () => new Response("Not found", { status: 404 }));

  await openApp("/");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The local match service could not answer. Check that it is running, then try again.",
  );
  expect(screen.queryByRole("heading", { name: "Choose your team" })).not.toBeInTheDocument();
});

it("reports a plain saved-team 404 in the Library", async () => {
  replies.set("/api/work/my-team", () => new Response("Not found", { status: 404 }));

  await openApp("/library");
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your team choice.");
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
  await screen.findByText("No games on this computer yet.");

  await user.tab({ shift: true });
  expect(team).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("heading", { name: "My team" })).toBeInTheDocument();
  await screen.findByText("No teams in your Library yet.");
});

it("loads a game card and opens its review with Enter", async () => {
  let finishRequest: (response: Response) => void = () => {};
  const games = new Promise<Response>((resolve) => {
    finishRequest = resolve;
  });
  replies.set(libraryPath, () => games);
  const user = await openApp("/library", true);

  expect(screen.getByRole("status")).toHaveTextContent("Loading games");
  expect(fetchApi).toHaveBeenCalledWith(libraryPath, expect.objectContaining({
    method: "POST", signal: expect.any(AbortSignal),
  }));

  finishRequest(Response.json(libraryResult([inventedGame])));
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

  for (let step = 0; step < 8; step += 1) {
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
  expect(screen.queryByText("Rounds unknown")).not.toBeInTheDocument();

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

it("labels a whitespace-only card map as unknown", async () => {
  respondWithGames([{ ...inventedGame, map: "  " }]);
  await openApp("/library", true);

  const card = await screen.findByRole("link", { name: /Long Practice Team/ });
  expect(within(card).getByText("Unknown map")).toBeVisible();
  expect(mapImageUrl).toHaveBeenCalledWith(null, "card");
});

it("uses the same card label and picture for plain and padded map names", async () => {
  const path = "/assets/invented-ascent-card.png";
  vi.mocked(mapImageUrl).mockImplementation((name, kind) =>
    name === "Ascent" && kind === "card" ? path : undefined,
  );
  respondWithGames([inventedGame, { ...inventedGame, id: "invented-padded-map", map: " Ascent " }]);
  await openApp("/library", true);

  const cards = await screen.findAllByRole("link", { name: /Long Practice Team/ });
  expect(cards).toHaveLength(2);
  expect(cards.map((card) => card.querySelector(".game-map-name")?.textContent)).toEqual(["Ascent", "Ascent"]);
  for (const card of cards) {
    expect(within(card).getByRole("presentation")).toHaveAttribute("src", path);
  }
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
  expect(screen.queryByText("No games on this computer yet.")).not.toBeInTheDocument();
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

// Library cards name the stage and every evaluation status, as on the LibA board (Abudi, 2026-12-15).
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

it("keeps the stage off a team's cards on My team, as on the My team board", async () => {
  respondWithTeams([blue, red]);
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeam(teamOverview(blue, [blueGame]));
  await openApp("/my-team", true);

  const card = within(await screen.findByRole("list", { name: "Games" })).getByRole("link");
  expect(card).not.toHaveTextContent("Quarterfinals");
  expect(card).not.toHaveAccessibleName(/Stage:/);
  expect(within(card).queryByText("Not started")).not.toBeInTheDocument();
});

it("leaves the normal Library empty when the API only returns an invented game", async () => {
  respondWithGames([inventedGame]);
  await openApp("/library");

  expect(await screen.findByText("No games on this computer yet.")).toBeVisible();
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
  respondWithTeams([blue, red, green]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  respond("/work/my-team", { team_id: "invented-blue" });
  libraryStatuses = { [inventedGame.id]: "Done", [anotherGame.id]: "In progress" };
  respond("/work/evaluation-statuses", libraryStatuses);
  const user = await openApp("/my-team", true);

  await screen.findByText("Done");
  const myTeamCard = await screen.findByRole("link", { name: /The Extremely Long Practice Team Name/ });
  expect(within(screen.getByRole("list", { name: "Games" })).queryByText("Practice Green")).not.toBeInTheDocument();
  expect(await within(myTeamCard).findByText("Done")).toBeVisible();
  expect(within(myTeamCard).getByText("Win")).toBeVisible();

  await user.click(screen.getByRole("link", { name: "Library" }));
  expect(await screen.findByRole("link", { name: /In progress.*Practice Green/ })).toBeVisible();
  const libraryCard = screen.getByRole("link", { name: /The Extremely Long Practice Team Name/ });
  // The picture part is the same card. My team adds the result and leaves out the stage, and below it names the
  // opponent from the team's side, as on the My team board; the Library names both teams and the stage, as on LibA.
  const teamArtWithoutOutcome = myTeamCard.querySelector(".game-art")!.cloneNode(true) as HTMLElement;
  teamArtWithoutOutcome.querySelector(".game-outcome")?.remove();
  expect(myTeamCard.querySelector(".game-stage")).toBeNull();
  expect(libraryCard.querySelector(".game-stage")).toHaveTextContent("Quarterfinals");

  await waitFor(() => {
    const libraryArt = libraryCard.querySelector(".game-art")!.cloneNode(true) as HTMLElement;
    libraryArt.querySelector(".game-stage")?.remove();
    expect(libraryArt.outerHTML).toBe(teamArtWithoutOutcome.outerHTML);
  });
  expect(myTeamCard.querySelector(".game-versus")).toHaveTextContent(/^vsPRPractice Red.*13-0Rounds won$/);
  expect(libraryCard.querySelector(".game-versus")).toBeNull();
  expect(libraryCard).toHaveAttribute("href", myTeamCard.getAttribute("href"));

  await user.click(libraryCard);
  libraryStatuses = { [inventedGame.id]: "In progress" };
  await user.click(screen.getByRole("link", { name: "Library" }));
  expect(await screen.findByRole("link", { name: /In progress.*Long Practice Team/ })).toBeVisible();
});

it("keeps the Library card when the saved evaluation could not be read", async () => {
  respondWithGames([{ ...inventedGame, source: "local" }]);
  libraryStatuses = null;
  await openApp("/library");

  const card = await screen.findByRole("link", { name: /Long Practice Team/ });
  expect(await within(card).findByText("Status unavailable")).toBeVisible();
  expect(within(card).queryByText("Not started")).not.toBeInTheDocument();
});

it("shows only the My team card whose saved evaluation can't be read as unavailable", async () => {
  const otherGame = { ...blueGame, game: { ...inventedGame, id: "invented-other" } };
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame, otherGame]));
  respond("/work/evaluation-statuses", { [inventedGame.id]: null, [otherGame.game.id]: "Done" });
  await openApp("/", true);

  const [unreadable, readable] = await screen.findAllByRole("link", { name: /Long Practice Team/ });
  expect(await within(unreadable).findByText("Status unavailable")).toBeVisible();
  expect(within(unreadable).queryByText("Not started")).not.toBeInTheDocument();
  expect(await within(readable).findByText("Done")).toBeVisible();
});

it.each([
  ["Library", "Library"],
  ["My team", /Long Practice Team/],
])("shows the status on the %s card as soon as it is changed on the Evaluations page", async (page, heading) => {
  const game = { ...inventedGame, source: "local" as const };
  respondWithGames([game]);
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red], "local");
  respondWithTeam(teamOverview(blue, [{ ...blueGame, game }]), "local");
  respond(`/work${reviewPath}/evaluation`, { detail: "No saved work here yet." }, 404);
  let saved: components["schemas"]["EvaluationDocument"] | undefined;
  let finishSave = () => {};
  const order: string[] = [];
  const answer = fetchApi.getMockImplementation()!;
  fetchApi.mockImplementation(async (path, options) => {
    if (path === `/api/work${reviewPath}/evaluation` && options?.method === "PUT") {
      // The save is slow: the coach is back on the cards before it is written.
      await new Promise<void>(resolve => { finishSave = resolve; });
      saved = JSON.parse(String(options.body));
      order.push("save");
      return new Response(null, { status: 204, headers: { ETag: '"invented-1"' } });
    }
    if (path === libraryPath) {
      order.push("statuses");
      libraryStatuses = { [inventedGame.id]: saved?.status ?? "Not started" };
    }
    if (path === "/api/work/evaluation-statuses") {
      order.push("statuses");
      return Response.json({ [inventedGame.id]: saved?.status ?? "Not started" });
    }
    return answer(path, options);
  });
  const user = await openApp(`/library${reviewPath}`);

  await user.click(await screen.findByRole("button", { name: "Evaluations" }));
  await user.click(await screen.findByRole("button", { name: /^Status:/ }));
  await user.click(screen.getByRole("menuitemradio", { name: "Done" }));
  await user.click(screen.getByRole("link", { name: page }));
  expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeVisible();
  // The status badges wait for the save, so they never show the status from before it.
  expect(order).toEqual([]);
  finishSave();

  const card = await screen.findByRole("link", { name: /Long Practice Team/ });
  expect(await within(card).findByText("Done")).toBeVisible();
  expect(order).toEqual(["save", "statuses"]);
});

it("applies each Library search and filter on the service and clears them from the page", async () => {
  const greenGame = { ...inventedGame, id: "invented-library-green", teams: [{ ...green, rounds_won: 5 }] };
  const havenGame = { ...inventedGame, id: "invented-library-haven", map: "Haven" };
  const bindGame = { ...inventedGame, id: "invented-library-bind", map: "Bind" };
  const otherAscentGame = { ...inventedGame, id: "invented-library-ascent" };
  const games = [inventedGame, greenGame, havenGame, bindGame, otherAscentGame];
  const full = {
    ...libraryResult(games, { [inventedGame.id]: "Done" }),
    teams: [{ ...green, games: 1 }, { ...red, games: 4 }, { ...blue, games: 4 }],
    maps: ["Ascent", "Bind", "Haven"],
  };
  let nextResult = full;
  replies.set(libraryPath, () => Response.json(nextResult));
  const user = await openApp("/library", true);
  const defaults = { source: "invented", search: "", order: "newest" } as const;
  const query = { ...defaults, search: "cup final" };
  const sort = () => screen.getByRole("button", { name: /Sort and filter/ });

  function returnGames(games: Game[]) {
    nextResult = {
      ...full, ...libraryResult(games, { [inventedGame.id]: "Done" }),
      teams: full.teams, maps: full.maps, total_games: full.total_games,
    };
  }

  expect(await screen.findByText("5 games")).toBeVisible();
  const search = screen.getByRole("searchbox", { name: "Search games" });
  returnGames([inventedGame, greenGame, havenGame, otherAscentGame]);
  fireEvent.change(search, { target: { value: query.search } });
  expect(await screen.findByText("4 of 5 games")).toBeVisible();
  expectLibraryQuery(query);
  expect(sort()).toHaveAccessibleName("Sort and filter");

  await user.click(sort());
  const team = within(screen.getByRole("group", { name: "Team" }));
  const map = within(screen.getByRole("group", { name: "Map" }));
  const evaluation = within(screen.getByRole("group", { name: "Evaluation" }));
  const order = within(screen.getByRole("group", { name: "Order" }));
  const allTeams = team.getByRole("button", { name: /All teams.*5\s*games/ });
  expect(allTeams).toHaveAttribute("aria-pressed", "true");
  // As in the prototype, "All" has a globe and the chosen row has a tick.
  expect(allTeams.querySelector(".my-team-all-icon")).not.toBeNull();
  expect(allTeams.querySelector(".my-team-tick")).not.toBeNull();
  returnGames([inventedGame, havenGame, otherAscentGame]);
  await user.click(team.getByRole("button", { name: /Practice Red.*4\s*games/ }));
  expect(await screen.findByText("3 of 5 games")).toBeVisible();
  expectLibraryQuery({ ...query, team_id: red.id });
  expect(sort()).toHaveAccessibleName("Sort and filter, 1 active filter");
  expect(team.getByRole("button", { name: /Practice Red.*4\s*games/ }).querySelector(".my-team-tick")).not.toBeNull();
  expect(allTeams.querySelector(".my-team-tick")).toBeNull();

  returnGames([inventedGame, otherAscentGame]);
  await user.click(map.getByRole("button", { name: "Ascent" }));
  expect(await screen.findByText("2 of 5 games")).toBeVisible();
  expect(sort()).toHaveAccessibleName("Sort and filter, 2 active filters");
  expectLibraryQuery({ ...query, team_id: red.id, map_name: "Ascent" });
  await user.click(map.getByRole("button", { name: "Ascent" }));
  expectLibraryQuery({ ...query, team_id: red.id, map_name: "Ascent" });

  returnGames([inventedGame]);
  await user.click(evaluation.getByRole("button", { name: "Done" }));
  expect(await screen.findByText("1 of 5 games")).toBeVisible();
  expect(sort()).toHaveAccessibleName("Sort and filter, 3 active filters");
  expectLibraryQuery({ ...query, team_id: red.id, map_name: "Ascent", evaluation: "Done" });

  returnGames([inventedGame]);
  await user.click(order.getByRole("button", { name: "Oldest first" }));
  expect(await screen.findByText("1 of 5 games")).toBeVisible();
  expect(sort()).toHaveAccessibleName("Sort and filter, 4 active filters");
  expectLibraryQuery({ ...query, team_id: red.id, map_name: "Ascent", evaluation: "Done", order: "oldest" });

  returnGames([inventedGame, greenGame, havenGame, otherAscentGame]);
  await user.click(screen.getByRole("button", { name: "Reset filters" }));
  expect(await screen.findByText("4 of 5 games")).toBeVisible();
  expect(search).toHaveValue(query.search);
  expectLibraryQuery(query);
  expect(sort()).toHaveAccessibleName("Sort and filter");
  expect(order.getByRole("button", { name: "Newest first" })).toHaveAttribute("aria-pressed", "true");

  returnGames([]);
  await user.click(map.getByRole("button", { name: "Bind" }));
  expect(await screen.findByText("No games match your search and filters.")).toBeVisible();
  expect(screen.getByText("0 of 5 games")).toBeVisible();
  const done = screen.getAllByRole("button", { name: "Done" })
    .find((button) => !button.hasAttribute("aria-pressed"))!;
  await user.click(done);
  expect(sort()).toHaveAttribute("aria-expanded", "false");

  nextResult = full;
  await user.click(screen.getByRole("button", { name: "Clear search and filters" }));
  expect(await screen.findByText("5 games")).toBeVisible();
  expect(search).toHaveValue("");
  expect(search).toHaveFocus();
  expect(sort()).toHaveAccessibleName("Sort and filter");
  expectLibraryQuery(defaults);
});

it("clears the Library's search and filters in one click while some games still match", async () => {
  const havenGame = { ...inventedGame, id: "invented-library-haven", map: "Haven" };
  const all = { ...libraryResult([inventedGame, havenGame]), maps: ["Ascent", "Haven"] };
  const onlyAscent = { ...all, ...libraryResult([inventedGame]), maps: all.maps, total_games: 2 };
  let nextResult: LibraryGames = all;
  replies.set(libraryPath, () => Response.json(nextResult));
  const user = await openApp("/library", true);
  const defaults = { source: "invented", search: "", order: "newest" } as const;
  const search = await screen.findByRole("searchbox", { name: "Search games" });
  const sort = screen.getByRole("button", { name: "Sort and filter" });
  const clear = () => screen.queryByRole("button", { name: "Clear search and filters" });
  expect(screen.getByText("2 games")).toBeVisible();
  expect(clear()).not.toBeInTheDocument();

  // A search and a filter together.
  nextResult = onlyAscent;
  fireEvent.change(search, { target: { value: "cup" } });
  expect(clear()).toBeVisible();
  await user.click(sort);
  await user.click(screen.getByRole("button", { name: "Ascent" }));
  expect(await screen.findByText("1 of 2 games")).toBeVisible();
  expectLibraryQuery({ ...defaults, search: "cup", map_name: "Ascent" });
  nextResult = all;
  await user.click(clear()!);
  expect(await screen.findByText("2 games")).toBeVisible();
  expect(search).toHaveValue("");
  expect(search).toHaveFocus();
  expect(sort).toHaveAccessibleName("Sort and filter");
  expectLibraryQuery(defaults);
  expect(clear()).not.toBeInTheDocument();

  // A filter alone, even when every game still matches.
  await user.click(sort);
  await user.click(screen.getByRole("button", { name: "Oldest first" }));
  expectLibraryQuery({ ...defaults, order: "oldest" });
  await user.click(clear()!);
  expectLibraryQuery(defaults);
  expect(clear()).not.toBeInTheDocument();
  expect(await screen.findByText("2 games")).toBeVisible();
});

it("filters the Library by a team recorded by name only", async () => {
  const nameless: Game = {
    ...inventedGame, id: "invented-no-id",
    teams: [inventedGame.teams[0], { ...inventedGame.teams[1], id: "", name: "Invented Nameless" }],
  };
  const teams = [{ id: "", name: "Invented Nameless", games: 1, missing: {} }, { ...red, games: 1 }];
  let nextResult: LibraryGames = { ...libraryResult([inventedGame, nameless]), teams };
  replies.set(libraryPath, () => Response.json(nextResult));
  const user = await openApp("/library", true);
  expect(await screen.findByText("2 games")).toBeVisible();

  nextResult = { ...libraryResult([nameless]), total_games: 2, teams };
  await user.click(screen.getByRole("button", { name: /Sort and filter/ }));
  const team = within(screen.getByRole("group", { name: "Team" }));
  await user.click(team.getByRole("button", { name: /Invented Nameless/ }));
  expect(await screen.findByText("1 of 2 games")).toBeVisible();
  expectLibraryQuery({ source: "invented", search: "", order: "newest", team_name: "Invented Nameless" });
  expect(team.getByRole("button", { name: /Invented Nameless/ })).toHaveAttribute("aria-pressed", "true");
  expect(team.getByRole("button", { name: /Practice Red/ })).toHaveAttribute("aria-pressed", "false");
});

it("tells apart Library teams that would otherwise read the same, as My team does", async () => {
  const unnamed = ["invented-unnamed-a", "invented-unnamed-b"].map((id) => (
    { id, name: null, games: 1, missing: { name: "Team name not recorded." } }
  ));
  const teams = [{ ...red, id: "", games: 1 }, { ...red, games: 1 }, ...unnamed];
  const games = unnamed.map((team) => ({
    ...inventedGame, id: team.id, teams: [inventedGame.teams[0], { ...team, rounds_won: 5 }],
  }));
  let nextResult: LibraryGames = { ...libraryResult(games), teams };
  replies.set(libraryPath, () => Response.json(nextResult));
  const user = await openApp("/library", true);

  await user.click(await screen.findByRole("button", { name: "Sort and filter" }));
  const choices = within(screen.getByRole("group", { name: "Team" }));
  expect(choices.getByRole("button", { name: /^Practice Red\s*\(name only\)\s*1\s*game$/ })).toBeVisible();
  expect(choices.getByRole("button", { name: /^Practice Red\s*1\s*game$/ })).toBeVisible();
  expect(choices.getByRole("button", { name: /^Unknown team\s*\(1\)\s*1\s*game$/ })).toBeVisible();
  const second = choices.getByRole("button", { name: /^Unknown team\s*\(2\)\s*1\s*game$/ });
  nextResult = { ...libraryResult([games[1]]), teams, total_games: 2 };
  await user.click(second);
  expect(await screen.findByText("1 of 2 games")).toBeVisible();
  expectLibraryQuery({ source: "invented", search: "", order: "newest", team_id: unnamed[1].id });
  expect(second).toHaveAttribute("aria-pressed", "true");
});

it("searches once typing pauses and keeps the cards on screen while the next result loads", async () => {
  replies.set(libraryPath, () => Response.json(libraryResult([inventedGame])));
  const user = await openApp("/library", true);
  const card = await screen.findByRole("link", { name: /The Extremely Long Practice Team Name/ });
  const searches = () => fetchApi.mock.calls.filter(([path]) => path === libraryPath).length;
  const before = searches();
  let finishRequest: (response: Response) => void = () => {};
  replies.set(libraryPath, () => new Promise<Response>((resolve) => {
    finishRequest = resolve;
  }));

  await user.type(screen.getByRole("searchbox", { name: "Search games" }), "cup");
  await waitFor(() => expect(searches()).toBe(before + 1));
  expectLibraryQuery({ source: "invented", search: "cup", order: "newest" });
  expect(card).toBeVisible();
  expect(screen.getByRole("list", { name: "Games" })).toHaveAttribute("aria-busy", "true");
  expect(screen.queryByText("Loading games")).not.toBeInTheDocument();
  const count = within(screen.getByRole("main")).getByText("Loading games…");

  finishRequest(Response.json({ ...libraryResult([]), total_games: 1 }));
  expect(await screen.findByText("No games match your search and filters.")).toBeVisible();
  expect(count).toHaveTextContent("0 of 1 game");
  expect(card).not.toBeInTheDocument();
  // Sample games can't be added to, so with no match there is nothing to list.
  expect(screen.queryByRole("list", { name: "Games" })).not.toBeInTheDocument();

  // From the first letter of another search, the page no longer says that no game matches.
  fireEvent.change(screen.getByRole("searchbox", { name: "Search games" }), { target: { value: "practice" } });
  expect(searches()).toBe(before + 1);
  expect(count).toHaveTextContent("Loading games…");
  expect(screen.queryByText("No games match your search and filters.")).not.toBeInTheDocument();
  await waitFor(() => expect(searches()).toBe(before + 2));
  expect(screen.queryByText("No games match your search and filters.")).not.toBeInTheDocument();
  finishRequest(Response.json(libraryResult([inventedGame])));
  expect(await screen.findByRole("link", { name: /The Extremely Long Practice Team Name/ })).toBeVisible();
  expect(count).toHaveTextContent("1 game");
});

it.each([
  ["finds no games", () => Response.json({ ...libraryResult([]), total_games: 1 })],
  ["fails", () => Response.json({ detail: "The Library can't be read." }, { status: 500 })],
])("keeps the cards when an earlier search %s while the coach types on", async (_, earlierReply) => {
  replies.set(libraryPath, () => Response.json(libraryResult([inventedGame])));
  await openApp("/library", true);
  const card = await screen.findByRole("link", { name: /The Extremely Long Practice Team Name/ });
  const search = screen.getByRole("searchbox", { name: "Search games" });
  const searches = () => fetchApi.mock.calls.filter(([path]) => path === libraryPath).length;
  const before = searches();
  let finishEarlier: (response: Response) => void = () => {};
  replies.set(libraryPath, () => new Promise<Response>((resolve) => {
    finishEarlier = resolve;
  }));
  fireEvent.change(search, { target: { value: "haven" } });
  await waitFor(() => expect(searches()).toBe(before + 1));

  replies.set(libraryPath, () => Response.json({ ...libraryResult([inventedGame]), total_games: 2 }));
  fireEvent.change(search, { target: { value: "ascent" } });
  await act(async () => {
    finishEarlier(earlierReply());
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(card).toBeVisible();
  expect(screen.getByText("Loading games…")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  expect(await screen.findByText("1 of 2 games")).toBeVisible();
  expectLibraryQuery({ source: "invented", search: "ascent", order: "newest" });
});

it("counts the coach's own filters when the Library can't answer, and marks the map under a new spelling", async () => {
  const library = { ...libraryResult([inventedGame]), maps: ["ascent"] };
  replies.set(libraryPath, () => Response.json(library));
  const user = await openApp("/library", true);
  const sort = await screen.findByRole("button", { name: "Sort and filter" });
  expect(screen.getByText("1 game")).toBeVisible();

  replies.set(libraryPath, () => Response.json({ detail: "The Library can't be read." }, { status: 500 }));
  await user.click(sort);
  await user.click(screen.getByRole("button", { name: "Ascent" }));
  expectLibraryQuery({ source: "invented", search: "", order: "newest", map_name: "ascent" });
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(sort).toHaveAccessibleName("Sort and filter, 1 active filter");
  expect(screen.queryByText("1 game")).not.toBeInTheDocument();
  expect(screen.queryByText("Loading games…")).not.toBeInTheDocument();

  replies.set(libraryPath, () => Response.json({ ...library, maps: ["Ascent"] }));
  await user.click(screen.getByRole("button", { name: "Oldest first" }));
  expect(await screen.findByText("1 game")).toBeVisible();
  expect(sort).toHaveAccessibleName("Sort and filter, 2 active filters");
  expect(screen.getByRole("button", { name: "Ascent" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "All maps" })).toHaveAttribute("aria-pressed", "false");
});

it("opens Add a game from Library and keeps Library selected", async () => {
  const user = await openApp("/library");

  expect(await screen.findByText("No games on this computer yet.")).toBeVisible();
  expect(screen.getByText("Add a game from a file or folder and it will show up here.")).toBeVisible();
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
  await screen.findByText("No teams in your Library yet.");
  const note = screen.queryByText("Sample data, invented results");

  if (loaded) {
    expect(note).toBeVisible();
  } else {
    expect(note).not.toBeInTheDocument();
  }
});

it.each([undefined, red.id])("keeps Cloud9 as home while browsing with a previous choice of %s", async saved => {
  const cloud9 = { ...blue, name: "Cloud9" };
  if (saved) respond("/work/my-team", { team_id: saved });
  respondWithTeams([red, cloud9]);
  respondWithTeam(teamOverview(cloud9, [blueGame]));
  respondWithTeam(teamOverview(red, [blueGame]));

  const user = await openApp("/my-team", true);
  expect(await screen.findByRole("heading", { name: "Cloud9" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Other teams" }));
  await user.click(screen.getByRole("button", { name: red.name! }));
  expect(await screen.findByRole("heading", { name: red.name! })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Make this my team" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Cloud9" }));
  expect(await screen.findByRole("heading", { name: "Cloud9" })).toBeVisible();
  expect(fetchApi.mock.calls.some(([, options]) => options?.method === "PUT")).toBe(false);
});

it("switches between the two Cloud9 rosters without saving a new home team", async () => {
  const cloud9 = { ...blue, name: "Cloud9" };
  const gc = { ...green, name: "Cloud9 GC" };
  respondWithTeams([gc, red, cloud9]);
  respondWithTeam(teamOverview(cloud9, [blueGame]));
  respondWithTeam(teamOverview(gc));
  const user = await openApp("/my-team", true);
  // Both rosters are named in full, as on the board.
  expect(await screen.findByRole("button", { name: "Cloud9", pressed: true })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cloud9 GC", pressed: false }));
  expect(await screen.findByRole("heading", { name: "Cloud9 GC" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Cloud9 GC", pressed: true })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Other teams" }));
  const others = within(document.querySelector<HTMLElement>(".my-team-other .my-team-panel")!);
  expect(others.queryByRole("button", { name: "Cloud9 GC" })).not.toBeInTheDocument();
  expect(others.queryByRole("button", { name: "Cloud9" })).not.toBeInTheDocument();
  expect(others.getByRole("button", { name: red.name! })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cloud9", pressed: false }));
  expect(await screen.findByRole("heading", { name: "Cloud9" })).toBeVisible();
  expect(fetchApi.mock.calls.some(([, options]) => options?.method === "PUT")).toBe(false);
});

it("shows Cloud9 GC's players as they are read, and never leaves the roster waiting on a failed read", async () => {
  // Invented games for both Cloud9 rosters. The GC roster has many games, so its players come in over several answers.
  const cloud9 = { ...blue, name: "Cloud9" };
  const gc = { ...green, name: "Cloud9 GC" };
  const gcGames = Array.from({ length: 5 }, (_, index) => ({
    ...blueGame, game: { ...inventedGame, source: "local" as const, id: "practice-gc-" + index },
  }));
  respondWithTeams([gc, red, cloud9], "local");
  respondWithTeam(teamOverview(cloud9, [blueGame]), "local");
  const full = teamOverview(gc, gcGames);
  respondWithTeam(full, "local");
  const answers: (() => Response)[] = [
    () => Response.json({ ...full, players: null, games_with_players: 0, games_checked: 2 }),
    () => Response.json({ ...full, games_with_players: 1, games_checked: 3 }),
    () => new Response("Busy", { status: 503 }),
    () => Response.json(full),
  ];
  let next!: () => void;
  replies.set("/api/teams/overview?team_id=invented-green&source=local&limit=0", () => new Promise<Response>(resolve => {
    next = () => resolve(answers.shift()!());
  }));
  const user = await openApp("/my-team");
  await user.click(await screen.findByRole("button", { name: "Cloud9 GC", pressed: false }));
  expect(await screen.findByRole("heading", { name: "Cloud9 GC" })).toBeVisible();
  const players = await screen.findByRole("region", { name: "Players" });
  expect(within(players).getByText("Loading players…")).toBeInTheDocument();

  await act(async () => next());
  expect(await within(players).findByText(
    "No players recorded in the newest 2 games. Checking the other 3.",
  )).toBeVisible();
  await act(async () => next());
  expect(await within(players).findByText(/Players recorded in 1 of the newest 3 games\. Checking the other 2\./)).toBeVisible();
  expect(within(players).getByRole("button", { name: "Details for Practice Player" })).toBeInTheDocument();

  await act(async () => next());
  expect(await within(players).findByRole("alert")).toHaveTextContent("The rest of the players could not be loaded.");
  // What was found is counted over the games checked, never over games the failed answer did not reach.
  expect(within(players).getByText(
    /Players recorded in 1 of the newest 3 games\. The other 2 could not be checked\./,
  )).toBeVisible();
  expect(within(players).queryByText(/Players recorded in 1 of 5 games/)).not.toBeInTheDocument();
  // The players already read stay while the coach tries again.
  expect(within(players).getByRole("button", { name: "Details for Practice Player" })).toBeInTheDocument();
  await user.click(within(players).getByRole("button", { name: "Try again" }));
  await act(async () => next());
  expect(await within(players).findByText(/Players recorded in 1 of 5 games\./)).toBeVisible();
  expect(within(players).queryByRole("alert")).not.toBeInTheDocument();
  expect(within(players).queryByText("Loading players…")).not.toBeInTheDocument();
});

it("keeps the games checked when a later roster request fails before any player is found", async () => {
  // Invented: the first answer checks 2 of 5 games and finds no players, then the next request fails.
  const games = Array.from({ length: 5 }, (_, index) => ({
    ...blueGame, game: { ...inventedGame, source: "local" as const, id: "practice-" + index },
  }));
  respondWithTeams([blue, red], "local");
  respond("/work/my-team", { team_id: blue.id });
  const full = teamOverview(blue, games);
  respondWithTeam(full, "local");
  const answers = [
    () => Response.json({ ...full, players: null, games_with_players: 0, games_checked: 2 }),
    () => new Response("Busy", { status: 503 }),
  ];
  replies.set("/api/teams/overview?team_id=invented-blue&source=local&limit=0", () => answers.shift()!());
  await openApp("/");
  const players = await screen.findByRole("region", { name: "Players" });
  expect(await within(players).findByRole("alert")).toHaveTextContent("Players could not be loaded.");
  expect(within(players).getByText("No players recorded in the newest 2 games. The other 3 could not be checked."))
    .toBeVisible();
  expect(within(players).getByRole("button", { name: "Try again" })).toBeVisible();
});

it("says a game whose records could not be read is unread, not a game with no players, and offers to try again", async () => {
  // Invented: the team's only game can't be read, then reads on the second try.
  respondWithTeams([blue, red], "local");
  respond("/work/my-team", { team_id: blue.id });
  const full = teamOverview(blue, [blueGame]);
  respondWithTeam(full, "local");
  const answers = [
    () => Response.json({ ...full, players: null, games_with_players: 0, games_checked: 1, games_unreadable: 1 }),
    () => Response.json(full),
  ];
  replies.set("/api/teams/overview?team_id=invented-blue&source=local&limit=0", () => answers.shift()!());
  const user = await openApp("/");
  const players = await screen.findByRole("region", { name: "Players" });
  expect(await within(players).findByText("This game could not be read.")).toBeVisible();
  expect(within(players).queryByText(/No players recorded/)).not.toBeInTheDocument();
  await user.click(within(players).getByRole("button", { name: "Try again" }));
  expect(await within(players).findByText(/Players recorded in 1 of 1 game\./)).toBeVisible();
  expect(within(players).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
});

it("counts roster coverage over the games of one answer when a game is added during the scan", async () => {
  // Invented: the page opens with four games; a fifth is added before the roster scan finishes.
  const games = Array.from({ length: 5 }, (_, index) => ({
    ...blueGame, game: { ...inventedGame, source: "local" as const, id: "practice-" + index },
  }));
  respondWithTeams([blue, red], "local");
  respond("/work/my-team", { team_id: blue.id });
  const four = teamOverview(blue, games.slice(0, 4));
  const five = teamOverview(blue, games);
  respondWithTeam(four, "local");
  const answers = [
    () => Response.json({ ...four, games_with_players: 1, games_checked: 3 }),
    // The new game is the newest, so the count starts again from it, over five games.
    () => Response.json({ ...five, games_with_players: 1, games_checked: 2 }),
    () => Response.json({ ...five, games_with_players: 5, games_checked: 5 }),
  ];
  let next!: () => void;
  replies.set("/api/teams/overview?team_id=invented-blue&source=local&limit=0", () => new Promise<Response>(resolve => {
    next = () => resolve(answers.shift()!());
  }));
  await openApp("/");
  const players = await screen.findByRole("region", { name: "Players" });
  await act(async () => next());
  expect(await within(players).findByText(/Players recorded in 1 of the newest 3 games\. Checking the other 1\./))
    .toBeVisible();
  await act(async () => next());
  // Fewer games checked than before is not a stalled scan: the set of games changed.
  expect(await within(players).findByText(/Players recorded in 1 of the newest 2 games\. Checking the other 3\./))
    .toBeVisible();
  expect(within(players).queryByRole("alert")).not.toBeInTheDocument();
  await act(async () => next());
  expect(await within(players).findByText(/Players recorded in 5 of 5 games\./)).toBeVisible();
  expect(within(players).queryByText(/of 4 games/)).not.toBeInTheDocument();
});

it("says when a team's games recorded no players, instead of waiting for them", async () => {
  respondWithTeams([blue, red], "local");
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeam({ ...teamOverview(blue, [blueGame, { ...blueGame, game: { ...inventedGame, id: "practice-2" } }]),
    players: null, games_with_players: 0 }, "local");
  await openApp("/");
  const players = await screen.findByRole("region", { name: "Players" });
  expect(await within(players).findByText("No players recorded in these 2 games.")).toBeVisible();
  expect(within(players).queryByText("Loading players…")).not.toBeInTheDocument();
});

it("shows placeholders for each team section until its overview arrives", async () => {
  respondWithTeams([blue, red]);
  respond("/work/my-team", { team_id: blue.id });
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  replies.set("/api/teams/overview?team_id=invented-blue&source=invented&limit=12&include_players=false", () => pending);
  respond("/teams/overview?team_id=invented-blue&source=invented&limit=0", teamOverview(blue, [blueGame]));
  await openApp("/my-team", true);
  await screen.findByRole("heading", { name: blue.name! });
  for (const message of ["Loading record…", "Loading recent results…", "Loading team games…", "Loading players…"]) {
    expect(screen.getByText(message).closest('[role="status"]')).toBeInTheDocument();
  }
  expect(screen.queryByText("Record unavailable")).not.toBeInTheDocument();
  finish(Response.json(teamOverview(blue, [blueGame])));
  await screen.findByRole("list", { name: "Games" });
  expect(screen.queryByText("Loading record…")).not.toBeInTheDocument();
  // Players are read on their own, after the record and the first cards.
  expect(await screen.findByRole("button", { name: "Details for Practice Player" })).toBeInTheDocument();
  expect(screen.queryByText("Loading players…")).not.toBeInTheDocument();
});

it("lets a coach pick a Library team on first open and restores that choice on reopening", async () => {
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  const fallback = fetchApi.getMockImplementation();
  fetchApi.mockImplementation(async (path, options) => {
    if (path === "/api/work/my-team" && options?.method === "PUT") {
      expect(JSON.parse(String(options.body))).toEqual({ team_id: blue.id });
      respond("/work/my-team", { team_id: blue.id });
      return new Response(null, { status: 204 });
    }
    return fallback!(path, options);
  });

  const user = await openApp("/", true);
  expect(await screen.findByRole("heading", { name: "Choose your team" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: blue.name! }));
  expect(await screen.findByRole("heading", { name: blue.name! })).toHaveFocus();
  const card = (await screen.findByRole("heading", { name: "Practice Player" })).closest("li")!;
  expect(within(card).getByText("2.00")).toBeVisible();
  expect(within(card).getByText("K/D over 1 game")).toHaveAttribute("title", "2 kills, 1 death");

  cleanup();
  await openApp("/", true);
  expect(await screen.findByRole("heading", { name: blue.name! })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Choose your team" })).not.toBeInTheDocument();
});

it("browses another team and makes it the saved team from the screen", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  respondWithTeam(teamOverview(red, [{ ...blueGame, outcome: "loss" }]));
  const fallback = fetchApi.getMockImplementation();
  fetchApi.mockImplementation(async (path, options) => {
    if (path === "/api/work/my-team" && options?.method === "PUT") {
      expect(JSON.parse(String(options.body))).toEqual({ team_id: red.id });
      respond("/work/my-team", { team_id: red.id });
      return new Response(null, { status: 204 });
    }
    return fallback!(path, options);
  });

  const user = await openApp("/", true);
  await screen.findByRole("heading", { name: blue.name! });
  const otherTeams = screen.getByRole("button", { name: "Other teams" });
  await user.click(otherTeams);
  await user.keyboard("{Escape}");
  expect(otherTeams).toHaveFocus();
  expect(otherTeams).toHaveAttribute("aria-expanded", "false");
  await user.keyboard("{Enter}");
  await user.tab();
  expect(screen.getByRole("button", { name: red.name! })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("heading", { name: red.name! })).toBeVisible();
  expect(fetchApi.mock.calls.some(([, options]) => options?.method === "PUT")).toBe(false);

  await user.click(screen.getByRole("button", { name: "Make this my team" }));
  expect(await screen.findByRole("button", { name: red.name!, pressed: true })).toBeVisible();
  expect(screen.getByRole("heading", { name: red.name! })).toHaveFocus();
  // The cards now take the new team's side: the opponent is the old team, and the new team's score comes first.
  const games = await screen.findByRole("list", { name: "Games" });
  expect(within(games).getByText(blue.name!).closest(".game-versus")).toBeInTheDocument();
  expect(within(games).getByText(`Rounds won in this game: ${red.name} 0, ${blue.name} 13`)).toBeInTheDocument();
});

it("drops the message about a failed save once the coach opens another team", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  respondWithTeam(teamOverview(red, [blueGame]));
  const fallback = fetchApi.getMockImplementation();
  fetchApi.mockImplementation(async (path, options) => (
    options?.method === "PUT" ? new Response(null, { status: 500 }) : fallback!(path, options)
  ));

  const user = await openApp("/", true);
  await user.click(await screen.findByRole("button", { name: "Other teams" }));
  await user.click(screen.getByRole("button", { name: red.name! }));
  await user.click(await screen.findByRole("button", { name: "Make this my team" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Your team choice could not be saved. Try again.");
  await user.click(screen.getByRole("button", { name: blue.name!, pressed: false }));
  expect(await screen.findByRole("heading", { level: 1, name: blue.name! })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each([
  { outcome: "succeeds", status: 204, coach: red },
  { outcome: "fails", status: 500, coach: blue },
])("colours the right team in a Library opened before a save of the choice $outcome", async ({ status, coach }) => {
  respondWithGames([inventedGame]);
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  respondWithTeam(teamOverview(red, [{ ...blueGame, outcome: "loss" }]));
  let finishSave!: () => void;
  const finished = new Promise<void>((resolve) => { finishSave = resolve; });
  const fallback = fetchApi.getMockImplementation();
  fetchApi.mockImplementation(async (path, options) => {
    if (path === "/api/work/my-team" && options?.method === "PUT") {
      await finished;
      if (status === 204) respond("/work/my-team", { team_id: red.id });
      return new Response(null, { status });
    }
    return fallback!(path, options);
  });

  const user = await openApp("/", true);
  await user.click(await screen.findByRole("button", { name: "Other teams" }));
  await user.click(screen.getByRole("button", { name: red.name! }));
  await user.click(await screen.findByRole("button", { name: "Make this my team" }));
  // The coach opens the Library while the choice is still on its way to the service.
  await user.click(screen.getByRole("link", { name: "Library" }));
  const card = await screen.findByRole("link", { name: /Practice Red/ });
  finishSave();

  await waitFor(() => {
    expect(within(card).getByText(coach.name!).closest(".game-team")).toHaveAttribute("data-side", "coach");
  });
});

// D-041: Cloud9 is home only in its own games. A game between two other teams still colours the saved team.
it("colours the saved team on a Library card of a game without Cloud9", async () => {
  const cloud9 = { id: "invented-c9", name: "Cloud9", missing: {} } satisfies LibraryTeam;
  const cloud9Game: Game = { ...inventedGame, id: "invented-c9-game", teams: [
    { ...cloud9, rounds_won: 13 }, { ...red, rounds_won: 9 },
  ] };
  replies.set(libraryPath, () => Response.json({
    ...libraryResult([inventedGame, cloud9Game]),
    teams: [{ ...cloud9, games: 1 }, { ...blue, games: 1 }, { ...red, games: 2 }],
  }));
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red, cloud9]);

  await openApp("/library", true);
  const cards = await screen.findAllByRole("link", { name: /Practice Red/ });
  const sideOf = (card: HTMLElement, name: string) => within(card).getByText(name).closest(".game-team");
  const [cloud9Card] = cards.filter((card) => within(card).queryByText("Cloud9"));
  const otherCard = cards.find((card) => card !== cloud9Card)!;
  await waitFor(() => expect(sideOf(otherCard, blue.name!)).toHaveAttribute("data-side", "coach"));
  expect(sideOf(otherCard, red.name!)).toHaveAttribute("data-side", "opponent");
  expect(sideOf(cloud9Card, "Cloud9")).toHaveAttribute("data-side", "coach");
  expect(sideOf(cloud9Card, red.name!)).toHaveAttribute("data-side", "opponent");
});

it("says how many games had players when none of the team's games had readable players", async () => {
  // Invented team with one game whose players could not be read.
  respondWithTeams([blue, red]);
  respondWithTeam({ ...teamOverview(blue, [blueGame]), players: null, games_with_players: 0,
    missing: { players: "No players could be read from this team's games." } });
  respond("/work/my-team", { team_id: blue.id });

  await openApp("/", true);
  expect(await screen.findByText("No players recorded in this game.")).toBeVisible();
});

it("treats a name made only of spaces as no name in the picker and heading", async () => {
  // Invented team with a whitespace-only name.
  const unnamed = { ...blue, name: "   " };
  respondWithTeams([unnamed, red]);
  respondWithTeam(teamOverview(unnamed));
  const fallback = fetchApi.getMockImplementation();
  fetchApi.mockImplementation(async (path, options) => {
    if (path === "/api/work/my-team" && options?.method === "PUT") {
      expect(JSON.parse(String(options.body))).toEqual({ team_id: unnamed.id });
      return new Response(null, { status: 204 });
    }
    return fallback!(path, options);
  });

  const user = await openApp("/", true);
  expect(await screen.findByRole("heading", { name: "Choose your team" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Unknown team" }));
  expect(await screen.findByRole("heading", { level: 1, name: "Unknown team" })).toBeVisible();
});

it("numbers teams that would otherwise read the same in the team picker and Other teams", async () => {
  const unnamed = (id: string): LibraryTeam => ({ id, name: null, missing: { name: "Team name not recorded." } });
  const [first, second] = [unnamed("invented-unnamed-a"), unnamed("invented-unnamed-b")];
  respondWithTeams([first, second, red]);
  respondWithTeam(teamOverview(first));
  const game = { ...inventedGame, teams: [{ ...inventedGame.teams[0], ...second }, inventedGame.teams[1]] };
  respondWithTeam(teamOverview(second, [{ ...blueGame, game }]));
  const fallback = fetchApi.getMockImplementation();
  fetchApi.mockImplementation(async (path, options) => {
    if (path === "/api/work/my-team" && options?.method === "PUT") {
      expect(JSON.parse(String(options.body))).toEqual({ team_id: second.id });
      respond("/work/my-team", { team_id: second.id });
      return new Response(null, { status: 204 });
    }
    return fallback!(path, options);
  });

  const user = await openApp("/", true);
  expect(await screen.findByRole("heading", { name: "Choose your team" })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Unknown team\s*\(1\)$/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: /^Unknown team\s*\(2\)$/ }));
  expect(await screen.findByRole("button", { name: /^Unknown team\s*\(2\)$/, pressed: true })).toBeVisible();
  expect(screen.getByRole("heading", { level: 1, name: "Unknown team (2)" })).toBeVisible();
  expect(await screen.findByRole("link", { name: /Unknown team\s*\(2\).*Practice Red/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Other teams" }));
  expect(screen.getByRole("button", { name: red.name! })).toBeVisible();
  await user.click(screen.getByRole("button", { name: /^Unknown team\s*\(1\)$/ }));
  expect(await screen.findByRole("heading", { level: 1, name: "Unknown team (1)" })).toBeVisible();
});

it("numbers team names that display the same after spaces collapse", async () => {
  // Invented team names that display identically despite the extra space.
  const doubleSpace = { ...red, id: "invented-double-space", name: "Practice  Red" };
  respondWithTeams([blue, red, doubleSpace]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  const fallback = fetchApi.getMockImplementation();
  fetchApi.mockImplementation(async (path, options) => {
    if (path === "/api/work/my-team" && options?.method === "PUT") {
      respond("/work/my-team", { team_id: blue.id });
      return new Response(null, { status: 204 });
    }
    return fallback!(path, options);
  });

  const user = await openApp("/", true);
  expect(await screen.findByRole("button", { name: /^Practice Red\s*\(1\)$/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Practice Red\s*\(2\)$/ })).toHaveTextContent("Practice  Red", {
    normalizeWhitespace: false,
  });
  await user.click(screen.getByRole("button", { name: blue.name! }));
  await user.click(await screen.findByRole("button", { name: "Other teams" }));
  expect(screen.getByRole("button", { name: /^Practice Red\s*\(1\)$/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Practice Red\s*\(2\)$/ })).toBeVisible();
});

it.each([
  ["in case", "Practice", "PRACTICE"],
  ["in how an accent is stored", "\u00c9quipe", "E\u0301quipe"],
])("numbers team names that differ only %s", async (_, first, second) => {
  // Invented team names that display identically in uppercase headings.
  respondWithTeams([{ ...blue, name: first }, { ...red, name: second }]);

  await openApp("/", true);
  expect(await screen.findByRole("heading", { name: "Choose your team" })).toBeVisible();
  expect(screen.getByRole("button", { name: new RegExp(`^${first}\\s*\\(1\\)$`) })).toBeVisible();
  expect(screen.getByRole("button", { name: new RegExp(`^${second}\\s*\\(2\\)$`) })).toBeVisible();
});

it("skips a picker number already used in a recorded team name", async () => {
  // Invented team names, including one that reads like a numbered choice.
  respondWithTeams([
    { ...blue, name: "Practice" },
    { ...red, name: "Practice" },
    { ...green, name: "PRACTICE  (1)" },
  ]);

  await openApp("/", true);
  expect(await screen.findByRole("heading", { name: "Choose your team" })).toBeVisible();
  expect(screen.getAllByRole("button", { name: /^Practice\s*\(1\)$/i })).toHaveLength(1);
  expect(screen.getByRole("button", { name: /^Practice\s*\(2\)$/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Practice\s*\(3\)$/ })).toBeVisible();
});

it("shows kills with no deaths without a ratio, and says when K/D is unavailable", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  const overview = teamOverview(blue, [blueGame]);
  const [player] = overview.players!;
  const noRatio = "A ratio needs at least one recorded death in the games counted.";
  const noTotals = "No game has complete kill and death totals for this player.";
  overview.players = [
    { ...player, kd: { ratio: null, kills: 4, deaths: 0, games: 1, missing: { ratio: noRatio } } },
    { ...player, id: "invented-second", name: "Practice Second", kd: null, missing: { kd: noTotals } },
  ];
  respondWithTeam(overview);

  await openApp("/", true);
  const noDeaths = (await screen.findByRole("heading", { name: "Practice Player" })).closest("li")!;
  expect(within(noDeaths).getByText("4 kills, no deaths in 1 game")).toBeVisible();
  expect(within(noDeaths).getByText("K/D")).toBeVisible();
  expect(within(noDeaths).getByText("—")).toHaveAttribute("title", noRatio);
  expect(within(noDeaths).queryByText(/unavailable|K\/D over/)).not.toBeInTheDocument();

  const missing = screen.getByRole("heading", { name: "Practice Second" }).closest("li")!;
  expect(within(missing).getByText("K/D unavailable")).toBeVisible();
  expect(within(missing).getByText("—")).toHaveAttribute("title", noTotals);
  expect(within(missing).queryByText(/K\/D over|no deaths/)).not.toBeInTheDocument();
});

it("shows agent coverage when no agent was recorded for a player", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  const overview = teamOverview(blue, [blueGame]);
  const [player] = overview.players!;
  const note = "No agent was recorded for this player.";
  overview.players = [{
    ...player, main_agent: null, agents: null, games_with_agent: 0, missing: { agents: note },
  }];
  respondWithTeam(overview);

  const user = await openApp("/", true);
  const card = (await screen.findByRole("heading", { name: "Practice Player" })).closest("li")!;
  expect(within(card).getByText(note)).toBeVisible();
  await user.click(within(card).getByRole("button", { name: /Details for Practice Player/ }));
  expect(within(card).getByText("0 of 1 game with an agent recorded")).toBeVisible();
});

it("shows on each player's row what the K/D was counted over, and the totals behind it in the details", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  const overview = teamOverview(blue, [blueGame]);
  const [player] = overview.players!;
  // Invented players and numbers.
  overview.players = [
    player,
    {
      ...player, id: "invented-second", name: "Practice Second",
      agents: ["Jett", "Sova", "Omen", "Viper", "Fade"].map((agent, index) => ({ agent, games: 5 - index })),
      games_with_agent: 15, observed_games: 16,
      kd: { ratio: 1.25, kills: 150, deaths: 120, games: 16, missing: {} },
    },
  ];
  respondWithTeam(overview);

  const user = await openApp("/", true);
  const row = (await screen.findByRole("heading", { name: "Practice Second" })).closest("li")!;
  expect(within(row).getByText("1.25")).toBeVisible();
  expect(within(row).getByText("K/D over 16 games")).toHaveAttribute("title", "150 kills, 120 deaths");
  // The row keeps to three agents; Details shows the rest and what the K/D was counted from.
  const agents = within(row).getByRole("list", { name: "Games played by agent" });
  expect(within(agents).getAllByRole("listitem")).toHaveLength(3);
  const details = within(row).getByRole("button", { name: /\+2.*Details for Practice Second/ });
  expect(details).toHaveAttribute("aria-expanded", "false");
  expect(within(row).getByText("150 kills, 120 deaths over 16 games")).not.toBeVisible();

  await user.click(details);
  expect(details).toHaveAttribute("aria-expanded", "true");
  expect(within(agents).getAllByRole("listitem")).toHaveLength(5);
  expect(within(row).getByText("150 kills, 120 deaths over 16 games")).toBeVisible();
  expect(within(row).getByText("15 of 16 games with an agent recorded")).toBeVisible();

  // One player's details at a time.
  const first = screen.getByRole("heading", { name: "Practice Player" }).closest("li")!;
  await user.click(within(first).getByRole("button", { name: /Details for Practice Player/ }));
  expect(details).toHaveAttribute("aria-expanded", "false");
  expect(within(first).getByText("2 kills, 1 death over 1 game")).toBeVisible();
});

it("keeps the games in the page's own scroll instead of a box of their own", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  await openApp("/", true);
  const games = await screen.findByRole("list", { name: "Games" });

  // Every rule of the page's styles, at every screen width, against the game list and everything around it.
  // Vitest leaves CSS imports empty, so the styles are read from their files.
  const style = document.createElement("style");
  style.textContent = ["my-team.css", "games.css"]
    .map((name) => readFileSync(join(import.meta.dirname, "games", name), "utf8")).join("\n");
  document.head.append(style);
  const sheet = style.sheet!;
  style.remove();
  expect(sheet.cssRules.length).toBeGreaterThan(50);
  const rules = (list: CSSRuleList): CSSStyleRule[] => [...list].flatMap((rule) =>
    rule instanceof CSSStyleRule ? [rule] : "cssRules" in rule ? rules((rule as CSSGroupingRule).cssRules) : []);
  // The Players list too: a tall Players column scrolls with the page, never in a box of its own.
  const around: Element[] = [];
  for (const start of [games, await screen.findByRole("list", { name: "Players" })]) {
    for (let element: Element | null = start; element && element.tagName !== "MAIN"; element = element.parentElement) {
      around.push(element);
    }
  }
  const boxes = rules(sheet.cssRules).filter((rule) =>
    around.some((element) => element.matches(rule.selectorText))
    && ["overflow", "overflow-y", "max-height", "height"].some((name) => rule.style.getPropertyValue(name)));
  expect(boxes.map((rule) => rule.selectorText)).toEqual([]);
  // Players sit beside or above the games, never below a list that grows.
  const players = screen.getByRole("region", { name: "Players" });
  expect(players.compareDocumentPosition(games) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("keeps the end of a Players column taller than the window in reach of the page's scroll", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  vi.stubGlobal("innerHeight", 720);
  let tall = 900;
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("my-team-roster") ? tall : 0;
  });
  await openApp("/", true);
  const players = await screen.findByRole("region", { name: "Players" });
  // 720 - 900 - 16: the column stops with its end 16 pixels above the bottom of the window.
  expect(players.style.getPropertyValue("--roster-top")).toBe("-196px");
  tall = 500;
  act(() => { window.dispatchEvent(new Event("resize")); });
  expect(players.style.getPropertyValue("--roster-top")).toBe("16px");
  height.mockRestore();
});

it("numbers players that would otherwise read the same", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  const overview = teamOverview(blue, [blueGame]);
  const [player] = overview.players!;
  overview.players = [{ ...player, name: null }, { ...player, id: "invented-second", name: "  " }, { ...player, id: "invented-third" }];
  respondWithTeam(overview);

  await openApp("/", true);
  const players = within(await screen.findByRole("list", { name: "Players" })).getAllByRole("heading");
  expect(players.map((name) => name.textContent)).toEqual(["Unknown player (1)", "Unknown player (2)", "Practice Player"]);
});

it("shows cards while evaluation statuses load", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  let sendStatuses!: (reply: Response) => void;
  const reply = new Promise<Response>((resolve) => { sendStatuses = resolve; });
  replies.set("/api/work/evaluation-statuses", () => reply);

  await openApp("/", true);
  expect(await screen.findByRole("list", { name: "Games" })).toBeVisible();
  expect(screen.queryByText("Status unavailable")).toBeNull();
  sendStatuses(Response.json({ [inventedGame.id]: "Done" }));
  expect(await screen.findByText("Done")).toBeVisible();
  expect(screen.getByText("1 game", { selector: "[role=status]" })).toBeVisible();
});

it("counts a single game as one game in the filter", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame]));
  respond("/teams/games?team_id=invented-blue&source=invented&result=loss&order=newest&limit=12", {
    games: [], matching_games: 0, total_games: 1,
  });

  const user = await openApp("/", true);
  await user.click(await screen.findByRole("button", { name: "Sort and filter" }));
  expect(screen.getByRole("button", { name: /^All opponents\s*1\s*game$/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Losses" }));
  expect(await screen.findByText("0 of 1 game")).toBeVisible();
});

it("never shows an agent by an ID it doesn't know", async () => {
  const agent = "7e7e7e7e-0000-0000-0000-000000000001";
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  const overview = teamOverview(blue, [blueGame]);
  const [player] = overview.players!;
  overview.players = [{ ...player, main_agent: agent, agents: [{ agent, games: 1 }] }];
  respondWithTeam(overview);

  await openApp("/", true);
  const card = (await screen.findByRole("heading", { name: "Practice Player" })).closest("li")!;
  expect(card).toHaveTextContent("Unknown agent");
  expect(within(card).getByRole("listitem")).toHaveAttribute("title", "Unknown agent · 1 game");
  expect(card).not.toHaveTextContent(/7e/);
});

it.each(["missing", "failed"])("shows an agent name in the list when its portrait is %s", async (portrait) => {
  const agent = "Invented Agent";
  const imageUrl = "/invented-assets/agent.png";
  vi.mocked(agentPortraitUrl).mockImplementation((name) => name === agent && portrait === "failed" ? imageUrl : undefined);
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  const overview = teamOverview(blue, [blueGame]);
  const [player] = overview.players!;
  overview.players = [{ ...player, main_agent: agent, agents: [{ agent, games: 1 }] }];
  respondWithTeam(overview);

  await openApp("/", true);
  const list = await screen.findByRole("list", { name: "Games played by agent" });
  const chip = within(list).getByRole("listitem");
  if (portrait === "failed") {
    const image = chip.querySelector("img")!;
    expect(image).toHaveAttribute("src", imageUrl);
    expect(within(chip).queryByText(agent, { selector: ":not(.sr-only)" })).not.toBeInTheDocument();
    fireEvent.error(image);
  }

  const label = within(chip).getByText(agent, { selector: ":not(.sr-only)" });
  expect(label).toBeVisible();
  expect(label).toHaveAttribute("aria-hidden", "true");
  expect(within(chip).getByText(`${agent},`, { selector: ".sr-only" })).toBeInTheDocument();
  expect(within(chip).getByText("1")).toBeVisible();
});

it("shows zero decided games beside Record when the record is unavailable", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue));

  await openApp("/", true);
  const unavailable = await screen.findByText("Record unavailable");
  expect(unavailable.previousElementSibling).toHaveTextContent(/^Record0 decided games$/);
});

it("says every game is left out of the last 10 when none has a date", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  const overview = teamOverview(blue, [blueGame]);
  overview.recent = {
    games: null, shown_games: 0, dated_games: 0, undated_games: 3, total_games: 3, missing: { games: "No dates." },
  };
  respondWithTeam(overview);

  await openApp("/", true);
  expect(await screen.findByText("3 games, none with a date, so all 3 are left out")).toBeVisible();
});

it("points to Add a game with an empty Library, including when a saved team has no games", async () => {
  const user = await openApp("/");
  expect(await screen.findByText("No teams in your Library yet.")).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Choose your team" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: "Add a game" }));
  expect(screen.getByRole("heading", { name: "Add a game" })).toBeVisible();

  respond("/work/my-team", { team_id: "invented-removed" });
  respondWithTeam(teamOverview({ id: "invented-removed", name: null, missing: { name: "Team unavailable." } }), "local");
  await user.click(screen.getByRole("link", { name: "My team" }));
  expect(await screen.findByText("No games for your team yet.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Add a game" })).toHaveAttribute("href", "/library/add");
  expect(screen.getByText("Record unavailable")).toBeVisible();
});

it("points to the Library instead of Add a game with sample data loaded", async () => {
  const user = await openApp("/my-team", true);
  expect(await screen.findByText("No teams in your Library yet.")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Add a game" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: "Open Library" }));
  expect(screen.getByRole("heading", { name: "Library" })).toBeVisible();
});

it("points to the Library from a team with no games on the hosted site", async () => {
  const removed = { id: "invented-removed", name: null, missing: { name: "Team unavailable." } };
  respondWithTeam(teamOverview(removed));
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  await saveMyTeam({ team_id: removed.id });
  const user = await openApp("/my-team", true, true);
  expect(await screen.findByText("No games for your team yet.")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Add a game" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: "Open Library" }));
  expect(screen.getByRole("heading", { name: "Library" })).toBeVisible();
});

it("calls a saved team that has left the Library My team, and shows its player coverage", async () => {
  const removed = { id: "invented-removed", name: null, missing: { name: "Team unavailable." } };
  respond("/work/my-team", { team_id: removed.id });
  respondWithTeam(teamOverview(removed), "local");

  await openApp("/");
  const players = await screen.findByRole("region", { name: "Players" });
  expect(within(players).getByText("No players recorded.")).toBeVisible();
  expect(screen.getByRole("heading", { level: 1, name: "My team" })).toBeVisible();
  expect(screen.getByRole("button", { name: "My team", pressed: true })).toBeVisible();
});

it("filters by an opponent recorded by name only", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  const overview = teamOverview(blue, [blueGame]);
  overview.opponents = [
    { id: "", name: "Invented Nameless", games: 1, missing: {} }, { ...red, games: 1 }, { ...green, games: 1 },
  ];
  overview.game_list.total_games = 2;
  respondWithTeam(overview);
  respond("/teams/games?team_id=invented-blue&source=invented&opponent_name=Invented+Nameless&result=all&order=newest&limit=12", {
    games: [blueGame], matching_games: 1, total_games: 2,
  });

  const user = await openApp("/", true);
  await user.click(await screen.findByRole("button", { name: "Sort and filter" }));
  await user.click(screen.getByRole("button", { name: /Invented Nameless/ }));
  expect(await screen.findByText("1 of 2 games")).toBeVisible();
  expect(screen.getByRole("button", { name: /Invented Nameless\s*1\s*game/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: /Practice Red\s*1\s*game/ })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("button", { name: /Invented Nameless\s*1\s*game/ }).querySelector(".my-team-tick"))
    .not.toBeNull();
  expect(screen.getByRole("button", { name: /All opponents/ }).querySelector(".my-team-tick")).toBeNull();
  expect(screen.getByRole("button", { name: /All opponents/ }).querySelector(".my-team-all-icon")).not.toBeNull();
  expect(screen.getByRole("button", { name: /Practice Green\s*1\s*game/ })).toBeVisible();  // Not on the list of teams.
  expect(screen.getByRole("button", { name: "Remove Invented Nameless" })).toBeVisible();
});

it("tells apart a team recorded by name only from a team with an ID and the same name", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  const [coach, opponent] = blueGame.game.teams;
  const noId = { ...blueGame.game, id: "invented-no-id", teams: [coach, { ...opponent, id: "  " }] };
  const overview = teamOverview(blue, [blueGame, { ...blueGame, game: noId }]);
  overview.opponents = [{ id: "", name: red.name, games: 1, missing: {} }, { ...red, games: 1 }];
  respondWithTeam(overview);
  respond("/teams/games?team_id=invented-blue&source=invented&opponent_name=Practice+Red&result=all&order=newest&limit=12", {
    games: [blueGame], matching_games: 1, total_games: 2,
  });

  const user = await openApp("/", true);
  expect(await cardOpponents()).toEqual(["Practice Red", "Practice Red (name only)"]);
  await user.click(screen.getByRole("button", { name: "Sort and filter" }));
  const nameOnly = screen.getByRole("button", { name: /^Practice Red\s*\(name only\)\s*1\s*game$/ });
  expect(screen.getByRole("button", { name: /^Practice Red\s*1\s*game$/ })).toBeVisible();
  await user.click(nameOnly);
  expect(await screen.findByText("1 of 2 games")).toBeVisible();
  expect(screen.getByRole("button", { name: "Remove Practice Red (name only)" })).toBeVisible();
});

it("marks the name-only opponent when names differ in spacing and capitals", async () => {
  // Invented opponent names that read the same in the filter.
  const name = " practice  RED ";
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  const overview = teamOverview(blue, [blueGame]);
  overview.opponents = [{ id: "", name, games: 1, missing: {} }, { ...red, games: 1 }];
  overview.game_list.total_games = 2;
  respondWithTeam(overview);
  respond("/teams/games?team_id=invented-blue&source=invented&opponent_name=+practice++RED+&result=all&order=newest&limit=12", {
    games: [blueGame], matching_games: 1, total_games: 2,
  });

  const user = await openApp("/", true);
  await user.click(await screen.findByRole("button", { name: "Sort and filter" }));
  const nameOnly = screen.getByRole("button", { name: /^practice RED\s*\(name only\)\s*1\s*game$/ });
  expect(screen.getByRole("button", { name: /^Practice Red\s*1\s*game$/ })).toBeVisible();
  await user.click(nameOnly);
  expect(await screen.findByText("1 of 2 games")).toBeVisible();
});

it("keeps a team's number when an opponent without an ID was recorded with that number", async () => {
  // Invented team names: two alike on the list, and an opponent that reads like one of them.
  const [team, twin] = [{ ...blue, name: "Practice" }, { ...red, name: "Practice" }];
  const opponents = [twin, { id: "", name: "Practice (1)", missing: {} }];
  respond("/work/my-team", { team_id: team.id });
  respondWithTeams([team, twin]);
  const overview = teamOverview(team, opponents.map((opponent) => ({
    ...blueGame,
    game: {
      ...inventedGame, id: `invented-against-${opponent.id}`,
      teams: [{ ...inventedGame.teams[0], ...team }, { ...inventedGame.teams[1], ...opponent }],
    },
  })));
  overview.opponents = opponents.map((opponent) => ({ ...opponent, games: 1 }));
  respondWithTeam(overview);

  await openApp("/", true);
  expect(await cardOpponents()).toEqual(["Practice (2)", "Practice (1) (1)"]);
  expect(screen.getByRole("heading", { level: 1, name: "Practice (1)" })).toBeVisible();
  // The card names the team itself only in its score, as "vs" already says whose side it takes.
  const scores = [...document.querySelectorAll(".game-versus .game-score .sr-only")];
  expect(scores.map((score) => score.textContent)).toEqual([
    "Rounds won in this game: Practice (1) 13, Practice (2) 0",
    "Rounds won in this game: Practice (1) 13, Practice (1) (1) 0",
  ]);
});

it("gives opponents that would otherwise read the same their number from the list of teams", async () => {
  const unnamed = (id: string): LibraryTeam => ({ id, name: null, missing: { name: "Team name not recorded." } });
  const [first, second] = [unnamed("invented-unnamed-a"), unnamed("invented-unnamed-b")];
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([{ ...green, name: "Unknown Team" }, first, second, blue, red]);
  // The game against Practice Red was recorded under an older name, and one game has no map.
  const games = [first, second, { ...red, name: "Practice Crimson" }].map((team): TeamGames["games"][number] => ({
    ...blueGame,
    game: {
      ...inventedGame, id: `invented-against-${team.id}`, map: team === second ? null : "Ascent",
      teams: [inventedGame.teams[0], { ...inventedGame.teams[1], ...team }],
    },
  }));
  const overview = teamOverview(blue, games);
  overview.opponents = [{ ...first, games: 1 }, { ...second, games: 1 }, { ...red, games: 1 }];
  overview.recent = {
    games: overview.opponents.map(({ id, name, missing }) => ({
      game_id: `invented-against-${id}`, started_at: "2030-01-02T12:00:00Z", opponent: { id, name, missing },
      outcome: "win", missing: {},
    })),
    shown_games: 3, dated_games: 3, undated_games: 0, total_games: 3, missing: {},
  };
  respondWithTeam(overview);
  respond("/teams/games?team_id=invented-blue&source=invented&opponent=invented-unnamed-b&result=all&order=newest&limit=12", {
    games: [games[1]], matching_games: 1, total_games: 3,
  });

  const user = await openApp("/", true);
  const results = within(await screen.findByRole("list", { name: "Recent results" })).getAllByRole("link");
  expect(results.map((link) => link.getAttribute("aria-label"))).toEqual([
    "Won · Unknown team (2) · Ascent · 2 Jan 2030",
    "Won · Unknown team (3) · Unknown map · 2 Jan 2030",
    "Won · Practice Red · Ascent · 2 Jan 2030",
  ]);
  // What the strip was counted over sits in its label, so the header keeps the board's height.
  expect(screen.getByText("Last 3 of 3 games, newest on the right")).toBeVisible();
  expect(await cardOpponents()).toEqual(["Unknown team (2)", "Unknown team (3)", "Practice Red"]);
  await user.click(screen.getByRole("button", { name: "Other teams" }));
  expect(screen.getByRole("button", { name: /^Unknown team\s*\(2\)$/ })).toBeVisible();
  await user.click(await screen.findByRole("button", { name: "Sort and filter" }));
  expect(screen.getByRole("button", { name: /^Unknown team\s*\(2\)\s*1\s*game$/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Practice Red\s*1\s*game$/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: /^Unknown team\s*\(3\)\s*1\s*game$/ }));
  expect(await screen.findByText("1 of 3 games")).toBeVisible();
  expect(screen.getByRole("button", { name: "Remove Unknown team (3)" })).toBeVisible();
  expect(await cardOpponents()).toEqual(["Unknown team (3)"]);
});

it("shows real team logos on My team, its card and the review's top bar", async () => {
  // An invented game between two real teams, as on the public sample.
  const cloud9 = { id: "invented-c9", name: "Cloud9", missing: {} } satisfies LibraryTeam;
  const liquid = { id: "invented-tl", name: "Team Liquid", missing: {} } satisfies LibraryTeam;
  const game: Game = { ...inventedGame, teams: [{ ...cloud9, rounds_won: 13 }, { ...liquid, rounds_won: 9 }] };
  respond("/work/my-team", { team_id: cloud9.id });
  respondWithTeams([cloud9, liquid]);
  const overview = { ...teamOverview(cloud9, [{ ...blueGame, game }]), opponents: [{ ...liquid, games: 1 }] };
  respondWithTeam(overview);
  respond("/teams/games?team_id=invented-c9&source=invented&opponent=invented-tl&result=all&order=newest&limit=12", overview.game_list);
  respond(reviewPath, { game, rounds: null, missing: { rounds: "Round records unavailable." } });
  const logoIn = (element: Element | null) => element?.querySelector("img.team-logo")?.getAttribute("src");

  const user = await openApp("/", true);
  const heading = await screen.findByRole("heading", { level: 1, name: "Cloud9" });
  expect(logoIn(heading.closest(".my-team-identity"))).toBe("/logos/cloud9.png");
  expect(logoIn(screen.getByRole("button", { name: "Cloud9", pressed: true }))).toBe("/logos/cloud9.png");
  await user.click(screen.getByRole("button", { name: "Other teams" }));
  expect(logoIn(screen.getByRole("button", { name: "Team Liquid" }))).toBe("/logos/team-liquid.png");
  await user.keyboard("{Escape}");

  const games = await screen.findByRole("list", { name: "Games" });
  expect(logoIn(games.querySelector(".game-versus"))).toBe("/logos/team-liquid.png");
  // The opponent keeps its logo in the filter and in the tag the filter leaves.
  await user.click(screen.getByRole("button", { name: "Sort and filter" }));
  const option = screen.getByRole("button", { name: /^Team Liquid\s*1\s*game$/ });
  expect(logoIn(option)).toBe("/logos/team-liquid.png");
  await user.click(option);
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(logoIn(await screen.findByRole("button", { name: "Remove Team Liquid" }))).toBe("/logos/team-liquid.png");

  await user.click(within(await screen.findByRole("list", { name: "Games" })).getByRole("link"));
  const match = within(screen.getByRole("banner")).getByRole("heading", { level: 1, name: /Cloud9/ });
  expect([...match.querySelectorAll("img.team-logo")].map((logo) => logo.getAttribute("src")))
    .toEqual(["/logos/cloud9.png", "/logos/team-liquid.png"]);
  // As on the prototype's top bar, the second team's logo follows its name.
  expect([...match.querySelectorAll(".review-team")].map((team) => team.getAttribute("data-logo"))).toEqual([null, "after"]);
});

it("names each kind of opponent on a My team card, and says when a game recorded none", async () => {
  const unnamed: LibraryTeam = { id: "invented-unnamed", name: null, missing: { name: "Team name not recorded." } };
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red, unnamed]);
  const [coach, opponent] = blueGame.game.teams;
  // Each game left out the opponent's name. Another game gives Practice Red's, and the last two have no ID or no opponent.
  const opponents = [red.id, unnamed.id, "  "].map((id) => [{ ...opponent, id, name: "   " }]);
  respondWithTeam(teamOverview(blue, [...opponents, []].map((others, index) => ({
    ...blueGame, game: { ...blueGame.game, id: `invented-blank-${index}`, teams: [coach, ...others] },
  }))));

  await openApp("/", true);
  expect(await cardOpponents()).toEqual(["Practice Red", "Unknown team", "Opponent not recorded", "Opponent not recorded"]);
  // The badge has the initials of the name shown, even when another game gave it.
  expect(await cardOpponents(".game-monogram")).toEqual(["PR", "?", "?", "?"]);
  // With no opponent recorded, its score is missing too, never 0.
  const lastScore = [...document.querySelectorAll(".game-versus .game-score")].at(-1)!;
  expect(lastScore).toHaveTextContent("Rounds won in this game: The Extremely Long Practice Team Name 13, Opponent not recorded unknown13-?");
});

it("says on the My team card what the score counts, in words that stay on screen", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(teamOverview(blue, [blueGame]));

  await openApp("/", true);
  await cardOpponents();
  const score = document.querySelector(".game-versus .game-score")!;
  // A touchscreen has no hover title, so the words sit beside the numbers.
  expect(within(score as HTMLElement).getByText("Rounds won", { exact: true })).toBeVisible();
  expect(score).toHaveTextContent("13-0Rounds won");
});

it("shows the opponent and the score as missing when both recorded teams have the team's ID", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue]);
  const [coach] = blueGame.game.teams;
  // The service reports no opponent and no result for this game, so the card has no score to take from either slot.
  const sameTeam = { ...blueGame, outcome: null, game: { ...blueGame.game, teams: [coach, { ...coach, rounds_won: 9 }] } };
  respondWithTeam(teamOverview(blue, [sameTeam]));

  await openApp("/", true);
  expect(await cardOpponents()).toEqual(["Opponent not recorded"]);
  const score = document.querySelector(".game-versus .game-score")!;
  expect(score).toHaveTextContent(/unknown.*\?-\?/);
  expect(score).not.toHaveTextContent(/13|9/);
});

it("keeps the number that tells same-named opponents apart outside the part of the name that is cut short", async () => {
  respond("/work/my-team", { team_id: blue.id });
  const unnamed = (id: string): LibraryTeam => ({ id, name: null, missing: { name: "Team name not recorded." } });
  const [first, second] = [unnamed("invented-unnamed-a"), unnamed("invented-unnamed-b")];
  respondWithTeams([blue, first, second]);
  const games = [first, second].map((team): TeamGames["games"][number] => ({
    ...blueGame,
    game: { ...inventedGame, id: `invented-against-${team.id}`, teams: [inventedGame.teams[0], { ...inventedGame.teams[1], ...team }] },
  }));
  respondWithTeam(teamOverview(blue, games));

  await openApp("/", true);
  await cardOpponents();
  const labels = [...document.querySelectorAll(".game-versus .game-team-label")];
  expect(labels.map((label) => label.getAttribute("title"))).toEqual(["Unknown team (1)", "Unknown team (2)"]);
  // Only the name is cut short, so the number is a sibling of it and never inside it.
  expect(labels.map((label) => label.querySelector(".game-team-name")?.textContent)).toEqual(["Unknown team", "Unknown team"]);
  expect(labels.map((label) => label.querySelector(".game-team-note")?.textContent)).toEqual([" (1)", " (2)"]);
});

it("uses service filters, removes individual tags, resets and opens the shared card's review", async () => {
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red, green]);
  const secondGame = {
    ...inventedGame, id: "invented-2", map: "Haven", teams: [inventedGame.teams[0], { ...green, rounds_won: 13 }],
  };
  const havenGame = { game: secondGame, outcome: "loss", missing: {} } satisfies TeamGames["games"][number];
  const overview = teamOverview(blue, [blueGame, havenGame]);
  respondWithTeam(overview);
  const filterBase = "/teams/games?team_id=invented-blue&source=invented";
  respond(`${filterBase}&opponent=invented-red&result=all&order=newest&limit=12`, {
    games: [blueGame], matching_games: 1, total_games: 2,
  });
  respond(`${filterBase}&opponent=invented-red&map_name=Haven&result=all&order=newest&limit=12`, {
    games: [], matching_games: 0, total_games: 2,
  });
  respond(`${filterBase}&map_name=Haven&result=all&order=newest&limit=12`, {
    games: [havenGame], matching_games: 1, total_games: 2,
  });
  respond(`${filterBase}&map_name=Haven&result=win&order=newest&limit=12`, {
    games: [], matching_games: 0, total_games: 2,
  });
  respond(`${filterBase}&result=all&order=oldest&limit=12`, {
    games: [havenGame, blueGame], matching_games: 2, total_games: 2,
  });

  const user = await openApp("/", true);
  const trigger = await screen.findByRole("button", { name: "Sort and filter" });
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: /Practice Red/ }));
  expect(await screen.findByText("1 of 2 games")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Haven" }));
  expect(await screen.findByText("No games match these filters")).toBeVisible();
  // A second click on the chosen map lets go of it.
  await user.click(screen.getByRole("button", { name: "Haven" }));
  expect(await screen.findByText("1 of 2 games")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Remove Haven" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Haven" }));
  expect(await screen.findByText("No games match these filters")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Remove Practice Red" }));
  expect(screen.getByRole("heading", { name: "Games" })).toHaveFocus();
  expect(await screen.findByText("1 of 2 games")).toBeVisible();

  await user.click(trigger);
  expect(screen.queryByRole("button", { name: "Draws" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Wins" }));
  expect(await screen.findByText("0 of 2 games")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.click(screen.getByRole("button", { name: "Reset filters" }));
  expect(screen.getByRole("heading", { name: "Games" })).toHaveFocus();
  expect(screen.getByText("2 games", { exact: true })).toBeVisible();

  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Oldest first" }));
  const gameList = await screen.findByRole("list", { name: "Games" });
  expect(within(gameList).getAllByRole("link")[0]).toHaveTextContent("Haven");
  await user.click(screen.getByRole("button", { name: "Reset filters" }));
  expect(screen.queryByRole("button", { name: "Remove Oldest first" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Newest first", pressed: true })).toBeVisible();
  expect(trigger).toHaveAttribute("data-active", "false");
  expect(within(screen.getByRole("list", { name: "Games" })).getAllByRole("link")[0]).toHaveTextContent("Ascent");
  screen.getByRole("button", { name: "Done" }).focus();
  await user.tab();
  expect(within(screen.getByRole("list", { name: "Games" })).getByRole("link", { name: /Ascent/ })).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  await user.keyboard("{Enter}");
  expect(await screen.findByRole("tab", { name: "Replay", selected: true })).toBeVisible();
});

it("keeps tied scores out of the record and dates recent results like the cards in any time zone", async () => {
  vi.stubEnv("TZ", "Europe/Paris");
  // Recorded without a zone, so the service reads it as 00:30 UTC on 2 January.
  const lateGame: Game = {
    ...inventedGame, id: "invented-late", map: "Haven", started_at: "2030-01-02T00:30:00",
    teams: inventedGame.teams.map(team => ({ ...team, rounds_won: 12 })),
  };
  const missing = { outcome: "No winner recorded." };
  const overview = teamOverview(blue, [{ game: lateGame, outcome: null, missing }, blueGame]);
  overview.record = { wins: 1, losses: 0, scored_games: 1, missing: {} };
  overview.recent = {
    games: [
      { game_id: inventedGame.id, started_at: "2026-09-10T12:00:00Z", opponent: red, outcome: "win", missing: {} },
      {
        game_id: lateGame.id, started_at: "2030-01-02T00:30:00Z", opponent: null, outcome: null,
        missing: { ...missing, opponent: "The opposing team was not recorded." },
      },
    ],
    // Two of three dated games are shown, as if the strip were full; one more game has no date.
    shown_games: 2,
    dated_games: 3,
    undated_games: 1,
    total_games: 4,
    missing: {},
  };
  respond("/work/my-team", { team_id: blue.id });
  respondWithTeams([blue, red]);
  respondWithTeam(overview);
  respond("/teams/games?team_id=invented-blue&source=invented&result=win&order=newest&limit=12", {
    games: [blueGame], matching_games: 1, total_games: 2,
  });
  respond(`/games/${encodeURIComponent(lateGame.id)}`, {
    game: lateGame, rounds: null, missing: { rounds: "Round records unavailable." },
  } satisfies components["schemas"]["GameDetail"]);

  const user = await openApp("/", true);
  const strip = await screen.findByRole("list", { name: "Recent results" });
  const results = within(strip).getAllByRole("link");
  expect(results.map((link) => link.getAttribute("aria-label"))).toEqual([
    expect.stringMatching(/^Won · Practice Red · Ascent · 10 Sept? 2026$/),
    "Result unavailable · Opponent not recorded · Haven · 2 Jan 2030",
  ]);
  for (const result of results) {
    expect(result).not.toHaveAttribute("title");
    expect(within(result).getByText(result.getAttribute("aria-label")!)).toHaveAttribute("aria-hidden", "true");
  }
  expect(results.map((link) => link.getAttribute("href"))).toEqual([
    `/library/games/${encodeURIComponent(inventedGame.id)}`,
    `/library/games/${encodeURIComponent(lateGame.id)}`,
  ]);
  expect(screen.getByText("2 of 4 games, the latest of the 3 with a date; 1 without a date is left out")).toBeVisible();
  const lateCard = within(await screen.findByRole("list", { name: "Games" })).getAllByRole("link")[0];
  expect(within(lateCard).getByText("2 Jan 2030")).toBeVisible();
  expect(within(lateCard).getByText("Result unavailable")).toBeVisible();
  expect(screen.getByText("Record").parentElement).toHaveTextContent(/^Record1 decided game1W - 0L$/);
  // With a game left out for having no date, the strip keeps the board's label and says what it was drawn from.
  expect(screen.getByText("Last 10 games, newest on the right")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Sort and filter" }));
  expect(screen.queryByRole("button", { name: "Draws" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Wins" }));
  expect(await screen.findByText("1 of 2 games")).toBeVisible();
  expect(screen.getByRole("button", { name: "Remove Wins only" })).toBeVisible();

  await user.click(results[1]);
  expect(await screen.findByRole("tab", { name: "Replay", selected: true })).toBeVisible();
  expect(screen.getByRole("banner")).not.toHaveTextContent("2 Jan 2030");
});

it("loads more game cards as the coach scrolls, while the full roster is still loading", async () => {
  const scrolling = watchScrolling();
  respondWithTeams([blue, red], "local");
  respond("/work/my-team", { team_id: blue.id });
  const cards = Array.from({ length: 26 }, (_, index) => ({
    ...blueGame, game: { ...inventedGame, source: "local" as const, id: "practice-" + index },
  }));
  const overview = teamOverview(blue, cards);
  overview.game_list.games = cards.slice(0, 12);
  respondWithTeam(overview, "local");
  replies.set("/api/teams/overview?team_id=invented-blue&source=local&limit=0", () => new Promise<Response>(() => {}));
  const page = "/teams/games?team_id=invented-blue&source=local&result=all&order=newest&limit=12&offset=";
  let finish!: (response: Response) => void;
  replies.set(`/api${page}12`, () => new Promise<Response>(resolve => { finish = resolve; }));
  let fail = true;
  replies.set(`/api${page}24`, () => fail
    ? new Response("Not available", { status: 503 })
    : Response.json({ games: cards.slice(24), matching_games: 26, total_games: 26 }));
  const user = await openApp("/");
  const list = await screen.findByRole("list", { name: "Games" });
  expect(list.children).toHaveLength(12);
  expect(screen.queryByRole("navigation", { name: "Game pages" })).not.toBeInTheDocument();
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();

  // Reaching the end twice while the next page loads asks for it once, with placeholder cards in the meantime.
  await scrolling.reachEnd();
  await scrolling.reachEnd();
  expect(screen.getByText("Loading more games…")).toBeInTheDocument();
  const requests = () => fetchApi.mock.calls.filter(([path]) => String(path).startsWith(`/api${page}`)).map(([path]) => path);
  expect(requests()).toEqual([`/api${page}12`]);
  finish(Response.json({ games: cards.slice(12, 24), matching_games: 26, total_games: 26 }));
  await waitFor(() => expect(list.children).toHaveLength(24));
  expect(screen.queryByText("Loading more games…")).not.toBeInTheDocument();

  // A page that can't load says so, and trying again picks up where the list stopped.
  await scrolling.reachEnd();
  expect(await screen.findByText("The next games could not be loaded.")).toBeVisible();
  await scrolling.reachEnd();
  expect(requests()).toEqual([`/api${page}12`, `/api${page}24`]);
  fail = false;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(list.children).toHaveLength(26));
  expect(screen.getByText("All 26 games shown")).toBeVisible();
  await scrolling.reachEnd();
  expect(requests()).toHaveLength(3);
  expect(scrolling.watching()).toBe(0);

  // A new filter starts the list again from its first page.
  respond("/teams/games?team_id=invented-blue&source=local&result=win&order=newest&limit=12",
    { games: cards.slice(0, 12), matching_games: 13, total_games: 26 });
  await user.click(screen.getByRole("button", { name: "Sort and filter" }));
  await user.click(screen.getByRole("button", { name: "Wins" }));
  await waitFor(async () => expect((await screen.findByRole("list", { name: "Games" })).children).toHaveLength(12));
  expect(screen.queryByText("All 26 games shown")).not.toBeInTheDocument();
  expect(scrolling.watching()).toBe(1);
});
