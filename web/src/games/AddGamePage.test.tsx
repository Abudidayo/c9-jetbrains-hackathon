import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../App";
import { watchScrolling } from "./scrollWatch.testing";

import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";

vi.mock("../map", () => ({ getMapByName: vi.fn(), mapImageUrl: vi.fn() }));

// Invented records for the add flow, used in the local app's mock API.
const game: components["schemas"]["Game"] = {
  ...inventedGame,
  source: "local",
  stage: "Practice Groups",
};
const existingGame = { ...game, id: "invented:another", map: "Haven" };
const importedGame = { ...game, added: true };
const importedDetail = {
  game: importedGame,
  rounds: [{
    number: 1,
    started_at: "2030-01-01T12:00:00Z",
    ended_at: "2030-01-01T12:01:00Z",
    winner_team_id: null,
    end_reason: null,
    teams: [],
    score_after: null,
    missing: {
      winner_team_id: "The winner was not recorded.",
      end_reason: "The end reason was not recorded.",
      score_after: "The score after this round cannot be counted: an earlier round, or the winner of this round or an "
        + "earlier one, was not recorded.",
    },
  }],
  missing: {},
} satisfies components["schemas"]["GameDetail"];
const selectedPath = "/practice/invented-games";
const jobPath = "/library/imports/practice-job";
const reviewPath = `/games/${encodeURIComponent(game.id)}`;
const replies = new Map<string, () => Response | Promise<Response>>();
const fetchApi = vi.fn<typeof fetch>();
const reason = "The file is missing rounds from the recorded game score.";
const emptyLibrary = {
  games: [],
  unreadable: [],
  unreadable_games: 0,
  matching_games: 0,
  total_games: 0,
  teams: [],
  maps: [],
} satisfies components["schemas"]["LibraryGames"];

function respond(path: string, body: unknown, status = 200) {
  replies.set(`/api${path}`, () => Response.json(body, { status }));
}

function checked(overrides: Partial<components["schemas"]["GameCheck"]> = {}) {
  respond("/library/check", {
    readable: true,
    already_in_library: false,
    game_id: game.id,
    game,
    message: "This game is ready to add.",
    can_retry: true,
    ...overrides,
  } satisfies components["schemas"]["GameCheck"]);
}

function job(status: components["schemas"]["ImportJob"]["status"], message = "") {
  return { job_id: "practice-job", game_id: game.id, status, message, can_retry: true } satisfies components["schemas"]["ImportJob"];
}

function requestsFor(path: string) {
  return fetchApi.mock.calls.filter(([url]) => url === `/api${path}`).map(([, options]) => options);
}

beforeEach(() => {
  replies.clear();
  respond("/auth/session", { name: "Practice Coach", email: "coach@example.test" });
  respond("/work/my-team", { detail: "No saved work here yet." }, 404);
  respond("/work/evaluation-statuses", {});
  respond("/games", { games: [], unreadable: [] });
  respond("/library/games", emptyLibrary);
  respond("/teams?source=local", { teams: [] });
  respond("/library/imports", job("checking"), 202);
  respond(reviewPath, importedDetail);
  respond(`${reviewPath}/rounds/1`, {
    game_id: game.id,
    round_number: 1,
    players: null,
    events: [],
    alive: [], star_uses: [],
    missing: { players: "No timed player observations were recorded for this round." },
  } satisfies components["schemas"]["Timeline"]);
  checked();
  fetchApi.mockReset().mockImplementation(async (url) => {
    const reply = replies.get(String(url));
    if (!reply) throw new Error(`Unexpected request: ${url}`);
    return reply();
  });
  vi.stubGlobal("fetch", fetchApi);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function openAddPage() {
  return render(
    <MemoryRouter initialEntries={["/library/add"]}>
      <App />
    </MemoryRouter>,
  );
}

async function findGames(typed = selectedPath) {
  openAddPage();
  const user = userEvent.setup();
  const input = await screen.findByRole("textbox", { name: "Game file or folder" });
  expect(input).toHaveValue("");
  await user.type(input, typed);
  await user.keyboard("{Enter}");
  return user;
}

it("shows the cards for a folder, marks an existing game and rechecks the chosen game by ID", async () => {
  const listed = {
    readable: false,
    already_in_library: false,
    choices: [
      { game: existingGame, already_in_library: true },
      { game, already_in_library: false },
      { game: { ...game, id: "invented:third", map: "Lotus" }, already_in_library: false },
    ],
    message: "Choose one game from this selection.",
    can_retry: true,
  } satisfies components["schemas"]["GameCheck"];
  respond("/library/check", listed);
  // Spaces around a pasted path are dropped.
  const user = await findGames(`  ${selectedPath}  `);

  expect(await screen.findByRole("heading", { name: "3 games found" })).toHaveFocus();
  expect(screen.getByText(selectedPath)).toBeVisible();
  const [existing, available, other] = within(screen.getByRole("list", { name: "Games found" })).getAllByRole("listitem");
  expect(within(existing).getByText("Haven")).toBeVisible();
  expect(within(existing).getByText("In your Library")).toBeVisible();
  expect(within(existing).getByRole("button", { name: "Added" })).toBeDisabled();
  expect(within(available).queryByRole("link")).toBeNull();
  // A game not started has no status tag, and isn't locked in.
  expect(within(available).queryByText(/Not started|Locked in/)).toBeNull();

  checked();
  await user.click(within(available).getByRole("button", { name: "Add to Library" }));
  expect(requestsFor("/library/check").map((request) => JSON.parse(String(request?.body)))).toEqual([
    { path: selectedPath },
    { path: selectedPath, game_id: game.id },
  ]);
  const imports = requestsFor("/library/imports");
  expect(imports).toHaveLength(1);
  expect(JSON.parse(String(imports[0]?.body))).toEqual({ path: selectedPath, game_id: game.id });
  expect(within(other).getByRole("button", { name: "Add to Library" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Pick another file or folder" })).toBeDisabled();
});

it("shows the path check and a single game card, then returns to the focused path field", async () => {
  let finishCheck!: (response: Response) => void;
  replies.set("/api/library/check", () => new Promise((resolve) => { finishCheck = resolve; }));
  const user = await findGames();
  expect(screen.getByRole("status")).toHaveTextContent("Looking for games in this folder...");
  expect(screen.queryByRole("button", { name: "Add to Library" })).toBeNull();
  finishCheck(Response.json({ game, readable: true, already_in_library: false, message: "" }));

  expect(await screen.findByRole("heading", { name: "1 game found" })).toBeVisible();
  expect(screen.queryByText("Looking for games in this folder...")).toBeNull();
  expect(screen.getByText("Ascent")).toBeVisible();
  expect(screen.getByText("1 Jan 2030")).toBeVisible();
  // The tournament and stage are on hover over the date, and read to a screen reader.
  expect(screen.getByText("1 Jan 2030").closest(".game-meta")).toHaveAttribute("title", "Invented scrim, Practice Groups");
  expect(screen.getByText(", Invented scrim, Practice Groups")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add to Library" })).toBeEnabled();

  await user.click(screen.getByRole("button", { name: "Pick another file or folder" }));
  const input = screen.getByRole("textbox", { name: "Game file or folder" });
  expect(input).toHaveValue(selectedPath);
  expect(input).toHaveFocus();
});

it.each([
  ["", "No games found here. Check the path and try again."],
  ["The selected file or folder could not be found.", "The selected file or folder could not be found."],
])("returns to the path field when no games were found (%s)", async (message, displayed) => {
  checked({ readable: false, game: null, game_id: null, message });
  await findGames();
  expect(await screen.findByText(displayed)).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Game file or folder" })).toHaveAccessibleDescription(
    expect.stringContaining(displayed),
  );
  expect(screen.queryByRole("button", { name: "Add to Library" })).toBeNull();
});

it("keeps an unreadable game's card and shows its service reason", async () => {
  checked({ readable: false, message: reason });
  await findGames();
  expect(await screen.findByRole("heading", { name: "1 game found" })).toBeVisible();
  expect(screen.getByText("Ascent")).toBeVisible();
  expect(screen.getByText(`Could not add this game. ${reason} Your Library has not changed.`)).toBeVisible();
  expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  expect(requestsFor("/library/imports")).toHaveLength(0);
});

it("keeps a lasting check failure visible without offering to retry the same game", async () => {
  const message = "This game is marked as unfinished.";
  checked({ readable: false, message, can_retry: false });
  await findGames();
  expect(await screen.findByText(new RegExp(message))).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(screen.getByRole("button", { name: "Pick another file or folder" })).toBeEnabled();
});

it("keeps a lasting job failure visible without offering to run the same add again", async () => {
  const message = "This game is marked as unfinished.";
  respond(jobPath, { ...job("failed", message), can_retry: false });
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));
  expect(await screen.findByText(new RegExp(message))).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

it("only lifts the game cards that link to Review when the pointer is over them", async () => {
  checked({
    game: null,
    choices: [{ game, already_in_library: false }, { game: existingGame, already_in_library: true }],
  });
  await findGames();
  const list = await screen.findByRole("list", { name: "Games found" });
  const style = document.createElement("style");
  style.textContent = readFileSync(resolve(import.meta.dirname, "games.css"), "utf8");
  document.head.append(style);
  try {
    const [unlinked, linked] = list.querySelectorAll(".game-card");
    const lifted = Array.from(style.sheet!.cssRules).filter((rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule && rule.selectorText.endsWith(":hover")
      && rule.style.getPropertyValue("background") === "var(--color-control)",
    );
    const lifts = (card: Element) => lifted.some((rule) => card.matches(rule.selectorText.replace(/:hover$/, "")));
    expect(lifts(linked)).toBe(true);
    expect(lifts(unlinked)).toBe(false);
  } finally {
    style.remove();
  }
});

it.each(["single pick", "folder"])("links to a saved copy with missing records from a %s", async (kind) => {
  const warning = "A file listed for this game is missing from its folder.";
  const saved = { game: importedGame, already_in_library: true, library_records_missing: warning };
  if (kind === "single pick") checked(saved);
  else checked({ game: null, choices: [saved, { game: existingGame, already_in_library: false }] });

  await findGames();
  const list = await screen.findByRole("list", { name: "Games found" });
  const card = within(within(list).getAllByRole("listitem")[0]);
  expect(card.getByText("In your Library")).toBeVisible();
  expect(card.getByText(`Problem with the saved copy: ${warning}`)).toBeVisible();
  // It is an error, so it is in red (D-065).
  expect(card.getByText(`Problem with the saved copy: ${warning}`)).toHaveClass("form-error");
  expect(card.getByRole("link")).toHaveAttribute("href", `/library${reviewPath}`);
});

it("shows what to do when Find games receives a plain-text error", async () => {
  replies.set("/api/library/check", () => new Response("Internal Server Error", { status: 500 }));
  await findGames();

  expect(await screen.findByText(
    "The local match service could not answer. Check that it is running, then try again.",
  )).toBeVisible();
  expect(screen.queryByText(/HTTP/)).toBeNull();
});

it.each([false, true])("shows unavailable review status and no review link for an unreadable Library copy (multiple: %s)", async (multiple) => {
  const problem = "The stored game details could not be read.";
  const existing = { game, already_in_library: true, library_copy_problem: problem };
  checked(multiple
    ? {
        game: null,
        game_id: null,
        choices: [existing, { game: existingGame, already_in_library: false }],
      }
    : existing);

  await findGames();
  const [card] = within(await screen.findByRole("list", { name: "Games found" })).getAllByRole("listitem");
  expect(within(card).getByText(`In your Library, but its copy can't be opened. ${problem}`)).toBeVisible();
  expect(within(card).getByRole("button", { name: "Added" })).toBeDisabled();
  expect(within(card).queryByRole("link")).toBeNull();
  expect(within(card).getByText("Status unavailable")).toBeVisible();
  expect(within(card).queryByText("Not started")).toBeNull();
});

it.each(["Open game", "Go to Library"])("shows checking, copying and success, then follows %s", async (action) => {
  respond(jobPath, job("copying"));
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  expect(screen.getByText("Checking the game...")).toBeVisible();
  expect(await screen.findByText("Copying it into your Library...")).toBeVisible();
  respond("/library/games", {
    ...emptyLibrary,
    games: [{ game: importedGame, status: "Not started", missing: {} }],
    matching_games: 1,
    total_games: 1,
  } satisfies components["schemas"]["LibraryGames"]);
  respond(jobPath, job("done"));
  expect(await screen.findByText("Added to your Library")).toBeVisible();

  const libraryLink = screen.getByRole("link", { name: "Go to Library" });
  expect(libraryLink).toHaveAttribute("href", "/library");
  const openLink = screen.getByRole("link", { name: "Open game" });
  expect(openLink).toHaveAttribute("href", `/library${reviewPath}`);
  await user.click(screen.getByRole("link", { name: action }));
  if (action === "Open game") {
    expect(await screen.findByRole("tab", { name: "Replay" })).toBeVisible();
    await user.click(screen.getByRole("link", { name: "Library" }));
  }

  expect(await screen.findByRole("link", { name: /Ascent/ })).toHaveAttribute("href", `/library${reviewPath}`);
  expect(screen.getByRole("link", { name: /Add a game/ })).toHaveTextContent(/^Add a game$/);
  expect(requestsFor("/library/games")).toHaveLength(1);
});

it("shows the job failure and starts a new job on Try again", async () => {
  respond(jobPath, job("failed", reason));
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));
  expect(await screen.findByText(`Could not add this game. ${reason} Your Library has not changed.`)).toBeVisible();
  expect(screen.queryByRole("link", { name: "Open game" })).toBeNull();

  respond(jobPath, job("done"));
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor("/library/imports")).toHaveLength(2);
});

it.each(["network error", "proxy 502", "unreadable answer"])("checks progress after losing the start response (%s)", async (failure) => {
  checked({
    game: null,
    game_id: null,
    choices: [
      { game, already_in_library: false },
      { game: existingGame, already_in_library: false },
    ],
  });
  if (failure === "network error") {
    replies.set("/api/library/imports", () => Promise.reject(new TypeError("Failed to fetch")));
  } else if (failure === "proxy 502") {
    respond("/library/imports", null, 502);
  } else {
    // The service accepted the add, but the answer with the job ID could not be read.
    replies.set("/api/library/imports", () => new Response("{", { status: 202 }));
  }

  const user = await findGames();
  const [card, other] = within(await screen.findByRole("list", { name: "Games found" })).getAllByRole("listitem");
  checked();
  await user.click(within(card).getByRole("button", { name: "Add to Library" }));

  const retry = await within(card).findByRole("button", { name: "Check progress again" });
  expect(within(card).getByText(/^Could not tell whether adding this game started\./)).toBeVisible();
  expect(within(card).queryByText(/^Could not start adding this game\./)).toBeNull();
  expect(within(other).getByRole("button", { name: "Add to Library" })).toBeDisabled();
  respond(reviewPath, { detail: "Game not found." }, 404);
  replies.set("/api/library/imports", () => {
    respond(reviewPath, importedDetail);
    return Response.json(job("checking"), { status: 202 });
  });
  respond(jobPath, job("done"));
  await user.click(retry);

  expect(await within(card).findByText("Added to your Library")).toBeVisible();
  expect(requestsFor("/library/check").map((request) => JSON.parse(String(request?.body)))).toEqual([
    { path: selectedPath },
    { path: selectedPath, game_id: game.id },
  ]);
  expect(requestsFor("/library/imports")).toHaveLength(2);
  expect(requestsFor(jobPath)).toHaveLength(1);
});

it("finds the saved game after losing the start response and the original path", async () => {
  const user = await findGames();
  replies.set("/api/library/imports", () => Promise.reject(new TypeError("Failed to fetch")));
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));
  const retry = await screen.findByRole("button", { name: "Check progress again" });

  const missingPath = "The selected file or folder could not be found.";
  checked({ readable: false, game: null, game_id: null, message: missingPath });
  respond("/library/imports", job("failed", missingPath), 202);
  await user.click(retry);

  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(screen.getByRole("link", { name: "Open game" })).toHaveAttribute("href", `/library${reviewPath}`);
  expect(requestsFor(reviewPath)).toHaveLength(1);
  expect(requestsFor("/library/check")).toHaveLength(1);
  expect(requestsFor("/library/imports")).toHaveLength(1);
});

it("offers to check progress after an empty job object arrives in the start reply", async () => {
  respond("/library/imports", {}, 202);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.getByText(/^Could not tell whether adding this game started\./)).toBeVisible();
  await user.click(retry);

  expect(await screen.findByRole("link", { name: "Open game" })).toHaveAttribute("href", `/library${reviewPath}`);
  expect(requestsFor("/library/imports")).toHaveLength(1);
  expect(requestsFor(jobPath)).toHaveLength(0);
});

it("shows the saved copy's details on the success card when the original changed before the add", async () => {
  const user = await findGames();
  const add = await screen.findByRole("button", { name: "Add to Library" });
  expect(screen.getByText("Ascent")).toBeVisible();
  respond(reviewPath, {
    ...importedDetail,
    game: { ...importedGame, map: "Lotus" },
  } satisfies components["schemas"]["GameDetail"]);
  respond(jobPath, job("done"));
  await user.click(add);

  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(screen.getByText("Lotus")).toBeVisible();
  expect(screen.queryByText("Ascent")).toBeNull();
});

it("shows the saved map when the folder recheck finds that another tab added the game", async () => {
  checked({
    game: null,
    game_id: null,
    choices: [
      { game, already_in_library: false },
      { game: existingGame, already_in_library: true },
    ],
  });
  const user = await findGames();
  const [card] = within(await screen.findByRole("list", { name: "Games found" })).getAllByRole("listitem");
  expect(within(card).getByText("Ascent")).toBeVisible();
  checked({ already_in_library: true, game: { ...importedGame, map: "Lotus" } });
  await user.click(within(card).getByRole("button", { name: "Add to Library" }));

  expect(await within(card).findByText("In your Library")).toBeVisible();
  expect(within(card).getByText("Lotus")).toBeVisible();
  expect(within(card).queryByText("Ascent")).toBeNull();
  expect(requestsFor("/library/imports")).toHaveLength(0);
});

it("rechecks the chosen card when the folder recheck replies about another game", async () => {
  checked({
    game: null,
    game_id: null,
    choices: [
      { game, already_in_library: false },
      { game: existingGame, already_in_library: false },
    ],
  });
  const user = await findGames();
  const [card] = within(await screen.findByRole("list", { name: "Games found" })).getAllByRole("listitem");
  checked({ already_in_library: true, game_id: existingGame.id, game: existingGame });
  await user.click(within(card).getByRole("button", { name: "Add to Library" }));

  // Nothing has started, so the coach can simply check the chosen game again.
  const retry = await within(card).findByRole("button", { name: "Try again" });
  expect(within(card).getByText("Could not start adding this game. The match service returned an unreadable response."))
    .toBeVisible();
  expect(within(card).queryByText("In your Library")).toBeNull();
  expect(requestsFor("/library/imports")).toHaveLength(0);

  checked({ already_in_library: true, game: importedGame });
  await user.click(retry);
  expect(await within(card).findByText("In your Library")).toBeVisible();
  expect(requestsFor("/library/imports")).toHaveLength(0);
});

it("checks progress again when the saved details are for another game", async () => {
  respond(jobPath, job("done"));
  respond(reviewPath, { ...importedDetail, game: existingGame });
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.queryByText("Added to your Library")).toBeNull();
  respond(reviewPath, importedDetail);
  await user.click(retry);

  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor("/library/imports")).toHaveLength(1);
});

it("checks progress again when recovery gets a mismatched game card", async () => {
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  respond(reviewPath, { detail: "Game not found." }, 404);
  const user = await findGames();
  const add = await screen.findByRole("button", { name: "Add to Library" });
  checked({ already_in_library: true, game: existingGame });
  await user.click(add);

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.queryByText("Added to your Library")).toBeNull();
  checked({ already_in_library: true, game: importedGame });
  await user.click(retry);

  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor("/library/imports")).toHaveLength(1);
});

it("rejects a Find games reply whose card and game ID disagree", async () => {
  checked({ game_id: existingGame.id, already_in_library: true });
  await findGames();

  expect(await screen.findByText("The match service returned an unreadable response.")).toBeVisible();
  expect(screen.queryByRole("list", { name: "Games found" })).toBeNull();
});

const unreadableReply = "The match service returned an unreadable response.";

it.each([
  { kind: "a card without teams", body: { game: { ...game, teams: undefined } } },
  { kind: "a choice with invalid team records", body: { game: null, game_id: null, choices: [
    { game: { ...game, teams: [null] }, already_in_library: false },
  ] } },
  { kind: "an invalid availability flag", body: { already_in_library: "false" } },
  { kind: "a game ready to add without its card", body: { game: undefined } },
  { kind: "a game ready to add without its name or card", body: { game: null, game_id: null } },
  { kind: "a game in the Library without its card", body: { readable: false, already_in_library: true, game: null } },
  { kind: "a named game without its card", body: { readable: false, game: null } },
])("rejects a Find games reply with $kind", async ({ body }) => {
  respond("/library/check", {
    readable: true, already_in_library: false, game_id: game.id, game, message: "Ready to add.", can_retry: true,
    ...body,
  });
  await findGames();

  expect(await screen.findByText(unreadableReply)).toBeVisible();
  expect(screen.queryByRole("list", { name: "Games found" })).toBeNull();
});

it.each([
  { kind: "a card without teams", body: { ...importedDetail, game: { ...importedGame, teams: undefined } } },
  { kind: "a string in place of the rounds", body: { ...importedDetail, rounds: "unreadable" } },
  { kind: "an invalid missing-rounds reason", body: { ...importedDetail, missing: { rounds: { problem: "missing" } } } },
  { kind: "no list of what is missing", body: { ...importedDetail, missing: undefined } },
  { kind: "a null round", body: { ...importedDetail, rounds: [null] } },
  { kind: "a text round number", body: { ...importedDetail, rounds: [{ ...importedDetail.rounds[0], number: "1" }] } },
  { kind: "a team with invalid credits", body: {
    ...importedDetail, rounds: [{ ...importedDetail.rounds[0], teams: [
      { team_id: "a", credits: "400", loadout_value: null, side: null, missing: {} },
    ] }],
  } },
  { kind: "an invalid round score", body: {
    ...importedDetail, rounds: [{ ...importedDetail.rounds[0], score_after: [{ team_id: "a", rounds_won: "1" }] }],
  } },
  { kind: "an invalid entry in the missing map", body: { ...importedDetail, missing: { unrelated: 7 } } },
  { kind: "an invalid game date", body: { ...importedDetail, game: { ...importedDetail.game, started_at: "unknown" } } },
  { kind: "an invalid round start date", body: { ...importedDetail, rounds: [{ ...importedDetail.rounds[0], started_at: "unknown" }] } },
  { kind: "an invalid round end date", body: { ...importedDetail, rounds: [{ ...importedDetail.rounds[0], ended_at: "unknown" }] } },
  { kind: "a game without a source", body: { ...importedDetail, game: { ...importedDetail.game, source: undefined } } },
])("checks progress again when saved details contain $kind", async ({ body }) => {
  respond(jobPath, job("done"));
  respond(reviewPath, body);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.getByText(`Could not check progress. ${unreadableReply}`)).toBeVisible();
  respond(reviewPath, importedDetail);
  await user.click(retry);
  expect(await screen.findByText("Added to your Library")).toBeVisible();
});

it.each([
  { kind: "no list of unreadable games", body: { games: [importedGame] } },
  { kind: "an invalid saved card", body: { games: [{ ...importedGame, teams: undefined }], unreadable: [] } },
  { kind: "no reason for an unreadable game", body: { games: [], unreadable: [{ id: game.id }] } },
])("checks progress again when the Library reply has $kind", async ({ body }) => {
  respond(jobPath, job("done"));
  respond(reviewPath, { detail: "Game not found." }, 404);
  respond("/games", body);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.getByText(`Could not check progress. ${unreadableReply}`)).toBeVisible();
  respond(reviewPath, importedDetail);
  await user.click(retry);
  expect(await screen.findByText("Added to your Library")).toBeVisible();
});

it.each([
  { kind: "review statuses", path: "/work/evaluation-statuses", body: { [game.id]: { status: "Done" } } },
  { kind: "the coach's team", path: "/work/my-team", body: { team_id: ["blue"] } },
])("shows an unreadable reply message for $kind and keeps the game card usable", async ({ path, body }) => {
  respond(path, body);
  await findGames();

  expect(await screen.findByText(unreadableReply)).toBeVisible();
  expect(await screen.findByRole("button", { name: "Add to Library" })).toBeEnabled();
});

it("opens the saved copy when another tab added a game from a folder of several games and the folder is gone", async () => {
  checked({
    game: null,
    game_id: null,
    choices: [
      { game, already_in_library: false },
      { game: existingGame, already_in_library: false },
    ],
  });
  const user = await findGames();
  const [card] = within(await screen.findByRole("list", { name: "Games found" })).getAllByRole("listitem");
  checked({ readable: false, game: null, game_id: null, message: "The selected file or folder could not be found." });
  await user.click(within(card).getByRole("button", { name: "Add to Library" }));

  expect(await within(card).findByRole("link", { name: "Open game" })).toHaveAttribute("href", `/library${reviewPath}`);
  expect(within(card).getByText("Added to your Library")).toBeVisible();
  expect(within(card).queryByText(/The selected file or folder could not be found/)).toBeNull();
  expect(requestsFor("/library/imports")).toHaveLength(0);
});

it("still says the folder is missing when a game from a folder of several games was not saved", async () => {
  checked({
    game: null,
    game_id: null,
    choices: [
      { game, already_in_library: false },
      { game: existingGame, already_in_library: false },
    ],
  });
  respond(reviewPath, { detail: "Game not found." }, 404);
  const user = await findGames();
  const [card] = within(await screen.findByRole("list", { name: "Games found" })).getAllByRole("listitem");
  checked({ readable: false, game: null, game_id: null, message: "The selected file or folder could not be found." });
  await user.click(within(card).getByRole("button", { name: "Add to Library" }));

  expect(await within(card).findByText(
    "Could not add this game. The selected file or folder could not be found. Your Library has not changed.",
  )).toBeVisible();
  expect(within(card).getByRole("button", { name: "Try again" })).toBeEnabled();
  expect(requestsFor("/library/imports")).toHaveLength(0);
});

it("still shows the service error when it rejects the start request", async () => {
  respond("/library/imports", { detail: reason }, 422);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  expect(await screen.findByText(`Could not start adding this game. ${reason}`)).toBeVisible();
  expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
});

it("offers to retry the add when the job and Library copy are both missing", async () => {
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  respond(reviewPath, { detail: "Game not found." }, 404);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));
  expect(await screen.findByText(
    "The progress of this add was lost, usually because the local match service restarted. Your Library has not changed.",
  )).toBeVisible();
  expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  expect(requestsFor("/library/check")).toHaveLength(2);
});

it.each([
  ["a plain 404 from something in between", () => new Response("Not Found", { status: 404 })],
  ["a 404 for an unknown address", () => Response.json({ detail: "Not Found" }, { status: 404 })],
])("checks the same add again when its progress answer is %s", async (_, reply) => {
  // Invented answer that doesn't say the add is gone, while the add is still copying and its saved copy isn't there yet.
  replies.set(`/api${jobPath}`, reply);
  respond(reviewPath, { detail: "Game not found." }, 404);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.queryByText(/The progress of this add was lost/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

  respond(jobPath, job("done"));
  respond(reviewPath, importedDetail);
  await user.click(retry);
  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor("/library/imports")).toHaveLength(1);
  expect(requestsFor(jobPath)).toHaveLength(2);
});

it("can't tell whether the add started when the start request times out at a gateway", async () => {
  const user = await findGames();
  // Invented gateway timeout: the service may still have started the add.
  replies.set("/api/library/imports", () => new Response("Gateway Timeout", { status: 504 }));
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.getByText(/^Could not tell whether adding this game started\./)).toBeVisible();
  await user.click(retry);
  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor("/library/imports")).toHaveLength(1);
});

it("asks for a path when only spaces are entered", async () => {
  openAddPage();
  const user = userEvent.setup();
  const input = await screen.findByRole("textbox", { name: "Game file or folder" });
  await user.type(input, "   ");
  await user.click(screen.getByRole("button", { name: "Find games" }));

  // The problem is in red with its sign, and so is the field, until the coach types in it.
  expect(await screen.findByText("Enter the full path to a game file or folder.")).toHaveClass("form-notice", "form-error");
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input).toHaveFocus();
  expect(requestsFor("/library/check")).toHaveLength(0);
  await user.type(input, "/games");
  expect(input).toHaveAttribute("aria-invalid", "false");
  expect(screen.queryByText("Enter the full path to a game file or folder.")).toBeNull();
});

it("opens the saved copy after a restart even when the original path is gone", async () => {
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  const user = await findGames();
  const add = await screen.findByRole("button", { name: "Add to Library" });
  checked({ readable: false, game: null, game_id: null, message: "The selected file or folder could not be found." });
  await user.click(add);

  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(screen.getByRole("link", { name: "Open game" })).toHaveAttribute("href", `/library${reviewPath}`);
  expect(screen.getByRole("link", { name: "Go to Library" })).toHaveAttribute("href", "/library");
  expect(requestsFor(reviewPath)).toHaveLength(1);
  expect(requestsFor("/library/check")).toHaveLength(1);
});

it("shows the unreadable saved copy after a restart when the Library lists its problem", async () => {
  const problem = "The stored game details could not be read.";
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  respond(reviewPath, { detail: "Game not found." }, 404);
  respond("/games", { games: [], unreadable: [{ id: game.id, added: true, reason: problem }] });
  const user = await findGames();
  const add = await screen.findByRole("button", { name: "Add to Library" });
  checked({ readable: false, game: null, game_id: null });
  await user.click(add);

  expect(await screen.findByText(`In your Library, but its copy can't be opened. ${problem}`)).toBeVisible();
  expect(within(screen.getByRole("list", { name: "Games found" })).queryByRole("link")).toBeNull();
  expect(requestsFor("/library/check")).toHaveLength(1);
});

it("shows a copy problem when the saved game is listed but still can't be opened after retrying", async () => {
  const problem = "The game's round records could not be read.";
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  respond(reviewPath, { detail: problem }, 503);
  respond("/games", { games: [importedGame], unreadable: [] });
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  expect(await screen.findByText(`In your Library, but its copy can't be opened. ${problem}`)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Check progress again" })).toBeNull();
  expect(requestsFor(reviewPath)).toHaveLength(2);
  expect(requestsFor("/library/check")).toHaveLength(1);
});

it.each([
  { message: "This game is marked as unfinished.", canRetry: false, found: true },
  { message: "The game's round records could not be read.", canRetry: true, found: true },
  { message: "The recorded final score could not be read.", canRetry: false, found: false },
])("shows the service's recheck reason after a lost add when can_retry is $canRetry and the game is found: $found", async ({ message, canRetry, found }) => {
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  respond(reviewPath, { detail: "Game not found." }, 404);
  const user = await findGames();
  const add = await screen.findByRole("button", { name: "Add to Library" });
  checked({ readable: false, message, can_retry: canRetry, ...(found ? {} : { game: null, game_id: null }) });
  await user.click(add);

  expect(await screen.findByText(`Could not add this game. ${message} Your Library has not changed.`)).toBeVisible();
  const retry = screen.queryByRole("button", { name: "Try again" });
  if (canRetry) expect(retry).toBeEnabled();
  else expect(retry).toBeNull();
  expect(requestsFor("/library/imports")).toHaveLength(1);
});

it("says why when neither the saved copy nor the original path can be found after a restart", async () => {
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  respond(reviewPath, { detail: "Game not found." }, 404);
  const user = await findGames();
  const add = await screen.findByRole("button", { name: "Add to Library" });
  checked({ readable: false, game: null, game_id: null, message: "The selected file or folder could not be found." });
  await user.click(add);

  expect(await screen.findByText(
    "Could not add this game. The selected file or folder could not be found. Your Library has not changed.",
  )).toBeVisible();
  expect(screen.getByRole("button", { name: "Pick another file or folder" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Check progress again" })).toBeNull();
  expect(requestsFor("/library/check")).toHaveLength(2);
});

it("offers to check progress again when the service cannot be reached after a restart", async () => {
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  respond(reviewPath, null, 502);
  const user = await findGames();
  const add = await screen.findByRole("button", { name: "Add to Library" });
  checked({ readable: false, game: null, game_id: null });
  await user.click(add);

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.getByText(/Could not check progress/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Pick another file or folder" })).toBeEnabled();
  respond(reviewPath, importedDetail);
  await user.click(retry);
  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor(reviewPath)).toHaveLength(2);
  expect(requestsFor("/library/check")).toHaveLength(1);
  expect(requestsFor("/library/imports")).toHaveLength(1);
  expect(requestsFor(jobPath)).toHaveLength(1);
});

it("checks the existing job again after a temporary progress error", async () => {
  respond(jobPath, { detail: "Temporarily unavailable." }, 502);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));
  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.getByText(/Could not check progress/)).toBeVisible();

  respond(jobPath, job("done"));
  await user.click(retry);
  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor("/library/imports")).toHaveLength(1);
});

const unreadableLibrary = "The Library could not be read.";

function libraryUnreadable(unreadable = true) {
  respond(reviewPath, unreadable ? { detail: unreadableLibrary } : importedDetail, unreadable ? 503 : 200);
  respond("/games", unreadable ? { detail: unreadableLibrary } : { games: [importedGame], unreadable: [] }, unreadable ? 503 : 200);
}

it("opens the saved game when the Library listing succeeds after a temporary detail error", async () => {
  respond(jobPath, job("done"));
  const user = await findGames();
  respond(reviewPath, { detail: unreadableLibrary }, 503);
  replies.set("/api/games", () => {
    respond(reviewPath, importedDetail);
    return Response.json({ games: [importedGame], unreadable: [] });
  });
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(screen.getByRole("link", { name: "Open game" })).toHaveAttribute("href", `/library${reviewPath}`);
  expect(requestsFor(reviewPath)).toHaveLength(2);
});

it("checks the saved copy again when the Library can't be read after the add is done", async () => {
  respond(jobPath, job("done"));
  libraryUnreadable();
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.getByText(`Could not check progress. ${unreadableLibrary}`)).toBeVisible();
  libraryUnreadable(false);
  await user.click(retry);
  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor("/library/imports")).toHaveLength(1);
  expect(requestsFor(jobPath)).toHaveLength(1);
});

it("still offers to check progress when the Library can't be read after losing the start response", async () => {
  replies.set("/api/library/imports", () => Promise.reject(new TypeError("Failed to fetch")));
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));
  libraryUnreadable();
  await user.click(await screen.findByRole("button", { name: "Check progress again" }));

  expect(await screen.findByText(`Could not check progress. ${unreadableLibrary}`)).toBeVisible();
  libraryUnreadable(false);
  await user.click(screen.getByRole("button", { name: "Check progress again" }));
  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor("/library/imports")).toHaveLength(1);
});

it("reads the review statuses again for Find games", async () => {
  openAddPage();
  const user = userEvent.setup();
  const input = await screen.findByRole("textbox", { name: "Game file or folder" });
  await waitFor(() => expect(requestsFor("/work/evaluation-statuses")).toHaveLength(1));
  // Another tab adds the game again after this page opened, and its kept review is Done.
  respond("/work/evaluation-statuses", { [game.id]: "Done" });
  checked({ already_in_library: true });
  await user.type(input, selectedPath);
  await user.keyboard("{Enter}");

  const card = within(await screen.findByRole("list", { name: "Games found" })).getByRole("listitem");
  expect(within(card).getByText("In your Library")).toBeVisible();
  expect(await within(card).findByText("Locked in")).toBeVisible();
});

it("reads the review statuses for Find games after the game check, so both see another tab's add", async () => {
  openAddPage();
  const user = userEvent.setup();
  const input = await screen.findByRole("textbox", { name: "Game file or folder" });
  await waitFor(() => expect(requestsFor("/work/evaluation-statuses")).toHaveLength(1));
  // Another tab finishes adding the game again while the check runs, and its kept review is Done.
  let finishCheck!: () => void;
  replies.set("/api/library/check", () => new Promise<Response>((resolve) => {
    finishCheck = () => {
      respond("/work/evaluation-statuses", { [game.id]: "Done" });
      resolve(Response.json({
        readable: true, already_in_library: true, game_id: game.id, game, message: "This game is ready to add.", can_retry: true,
      } satisfies components["schemas"]["GameCheck"]));
    };
  }));
  await user.type(input, selectedPath);
  await user.keyboard("{Enter}");
  await waitFor(() => expect(requestsFor("/library/check")).toHaveLength(1));
  expect(requestsFor("/work/evaluation-statuses")).toHaveLength(1);
  finishCheck();

  const card = within(await screen.findByRole("list", { name: "Games found" })).getByRole("listitem");
  expect(within(card).getByText("In your Library")).toBeVisible();
  expect(await within(card).findByText("Locked in")).toBeVisible();
  expect(within(card).queryByText("Not started")).toBeNull();
});

it("keeps a finished add in the Library when its saved copy can't be found or read afterwards", async () => {
  respond(jobPath, job("done"));
  respond(reviewPath, { detail: "Game not found." }, 404);
  // The new copy's folder can't be opened, so the listing can't tell which game it is.
  respond("/games", { games: [], unreadable: [{ id: null, added: true, reason: "The stored game details could not be read." }] });
  const user = await findGames();
  const card = within(await screen.findByRole("list", { name: "Games found" })).getByRole("listitem");
  await user.click(within(card).getByRole("button", { name: "Add to Library" }));

  expect(await within(card).findByText(
    "In your Library, but its copy can't be opened. The Library can't find or read it now.",
  )).toBeVisible();
  expect(within(card).queryByText(/restarted/)).toBeNull();
  expect(within(card).queryByRole("button", { name: "Try again" })).toBeNull();
  expect(within(card).getByRole("button", { name: "Added" })).toBeDisabled();
});

it("remembers a finished add when a Library outage clears but the saved folder is still unreadable", async () => {
  respond(jobPath, job("done"));
  libraryUnreadable();
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));
  const retry = await screen.findByRole("button", { name: "Check progress again" });

  respond(reviewPath, { detail: "Game not found." }, 404);
  respond("/games", { games: [], unreadable: [{ id: null, added: true, reason: "The stored game details could not be read." }] });
  await user.click(retry);

  expect(await screen.findByText("In your Library, but its copy can't be opened. The Library can't find or read it now.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(requestsFor("/library/imports")).toHaveLength(1);
  expect(requestsFor(jobPath)).toHaveLength(1);
});

it("shows the saved review status of a game added again", async () => {
  respond(jobPath, job("done"));
  const user = await findGames();
  const card = within(await screen.findByRole("list", { name: "Games found" })).getByRole("listitem");
  expect(within(card).queryByText(/Not started|Locked in/)).toBeNull();
  // The game was removed from the Library earlier, and its review was kept.
  respond("/work/evaluation-statuses", { [game.id]: "Done" });
  await user.click(within(card).getByRole("button", { name: "Add to Library" }));

  expect(await within(card).findByText("Added to your Library")).toBeVisible();
  expect(await within(card).findByText("Locked in")).toBeVisible();
  expect(within(card).queryByText("Not started")).toBeNull();
});

it.each([
  { kind: "a blank ID", reply: { ...job("done"), job_id: " " } },
  { kind: "an unknown status", reply: { ...job("checking"), status: "unexpected" } },
  { kind: "a failed status without a message", reply: { job_id: "practice-job", game_id: game.id, status: "failed" } },
  { kind: "a failed status with a blank message", reply: job("failed", " ") },
  { kind: "an invalid retry flag", reply: { ...job("failed", reason), can_retry: "false" } },
  { kind: "a game ID that is not text", reply: { ...job("done"), game_id: 7 } },
  { kind: "another job's ID", reply: { ...job("failed", reason), job_id: "another-job" } },
  { kind: "another game's ID", reply: { ...job("done"), game_id: existingGame.id }, wrongGame: true },
])("checks the same job again when the progress reply has $kind", async ({ reply, wrongGame }) => {
  respond(jobPath, reply);
  if (wrongGame) respond(reviewPath, { detail: "Game not found." }, 404);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.getByText(/^Could not check progress\./)).toBeVisible();
  expect(requestsFor(reviewPath)).toHaveLength(0);
  respond(jobPath, job("done"));
  respond(reviewPath, importedDetail);
  await user.click(retry);

  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor(jobPath)).toHaveLength(2);
  expect(requestsFor("/library/imports")).toHaveLength(1);
});

it.each([
  { kind: "null", rounds: null, missing: { rounds: "No round records were available for this game." } },
  { kind: "empty", rounds: [], missing: {} },
])("keeps the saved game with $kind rounds closed after a progress retry", async ({ rounds, missing }) => {
  respond(jobPath, null, 502);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));
  const retry = await screen.findByRole("button", { name: "Check progress again" });

  respond(jobPath, job("done"));
  respond(reviewPath, { ...importedDetail, rounds, missing });
  await user.click(retry);

  const problem = missing.rounds ?? "The game's round records could not be read.";
  expect(await screen.findByText(`In your Library, but its copy can't be opened. ${problem}`)).toBeVisible();
  expect(within(screen.getByRole("list", { name: "Games found" })).queryByRole("link")).toBeNull();
  expect(requestsFor("/library/imports")).toHaveLength(1);
});

it("opens the surviving rounds of a saved copy after a progress retry and shows the missing-records reason", async () => {
  respond(jobPath, null, 502);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));
  const retry = await screen.findByRole("button", { name: "Check progress again" });

  respond(jobPath, job("done"));
  respond(reviewPath, { ...importedDetail, missing: { rounds: reason } });
  await user.click(retry);

  expect(await screen.findByText("In your Library")).toBeVisible();
  expect(screen.getByText(`Problem with the saved copy: ${reason}`)).toBeVisible();
  const list = screen.getByRole("list", { name: "Games found" });
  expect(within(list).getByRole("link")).toHaveAttribute("href", `/library${reviewPath}`);
  expect(requestsFor("/library/imports")).toHaveLength(1);
});

it("aborts the add request and stops polling as soon as the screen closes", async () => {
  vi.useFakeTimers();
  respond(jobPath, job("copying"));
  const page = openAddPage();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const input = screen.getByRole("textbox", { name: "Game file or folder" });
  fireEvent.change(input, { target: { value: selectedPath } });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Find games" })); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Add to Library" })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(screen.getByText("Copying it into your Library...")).toBeVisible();

  page.unmount();
  await vi.advanceTimersByTimeAsync(1500);
  expect(requestsFor(jobPath)).toHaveLength(1);
  expect(requestsFor(jobPath)[0]?.signal?.aborted).toBe(true);
});

it("browses one team's games by map and year, shows more as the coach scrolls, and keeps file import separate", async () => {
  const scrolling = watchScrolling();
  const team = { id: "ivy", name: "Ivy", missing: {} };
  const other = { id: "oak", name: "Oak", missing: {} };
  respond("/teams?source=local", { teams: [team, other] });
  const games = Array.from({ length: 13 }, (_, index) => ({
    game: { ...game, id: `invented:${index}`, map: index === 11 ? "Haven" : "Ascent",
      started_at: index === 12 ? "2029-12-01T10:00:00Z" : game.started_at,
      teams: [{ ...team, rounds_won: 13 }, { ...other, rounds_won: 5 }] },
    outcome: "win", missing: {},
  }));
  respond("/teams/games?team_id=ivy&source=local", { games, matching_games: 13, total_games: 13 });
  respond("/teams/games?team_id=oak&source=local", { games: [], matching_games: 0, total_games: 0 });
  openAddPage();
  const user = userEvent.setup();
  const results = within(await screen.findByRole("list", { name: "Games in your Library" }));
  expect(results.getAllByRole("link")).toHaveLength(10);
  expect(screen.queryByRole("navigation", { name: "Game pages" })).not.toBeInTheDocument();
  // The list renders before its effect starts watching for the next scroll.
  await waitFor(() => expect(scrolling.watching()).toBe(1));
  await scrolling.reachEnd();
  expect(results.getAllByRole("link")).toHaveLength(11);
  expect(results.getAllByRole("link")[10]).toHaveAttribute("href", "/library/games/invented%3A10");
  expect(screen.getByText("All 11 games shown")).toBeVisible();
  expect(scrolling.watching()).toBe(0);
  await user.click(screen.getByRole("button", { name: /Haven/ }));
  expect(results.getByRole("link")).toHaveAttribute("href", "/library/games/invented%3A11");
  await user.click(screen.getByRole("button", { name: "Choose year, 2030" }));
  await user.click(screen.getByRole("button", { name: "2029" }));
  expect(results.getByRole("link")).toHaveAttribute("href", "/library/games/invented%3A12");
  await user.click(screen.getByRole("button", { name: "Sort and filter" }));
  await user.click(screen.getByRole("button", { name: "Invented scrim" }));
  expect(screen.getByRole("button", { name: "Practice Groups" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.click(screen.getByRole("button", { name: "Choose team, Ivy" }));
  await user.click(screen.getByRole("button", { name: "Oak" }));
  expect(await screen.findByText("No games for this team.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Import a file or folder" }));
  expect(screen.getByRole("textbox", { name: "Game file or folder" })).toBeVisible();
});

it("keeps one choice per map however a game wrote its name", async () => {
  const team = { id: "ivy", name: "Ivy", missing: {} };
  const other = { id: "oak", name: "Oak", missing: {} };
  respond("/teams?source=local", { teams: [team, other] });
  const games = ["Ascent", "ASCENT", " ascent "].map((map, index) => ({
    game: { ...game, id: `invented:${index}`, map, teams: [{ ...team, rounds_won: 13 }, { ...other, rounds_won: 5 }] },
    outcome: "win", missing: {},
  }));
  respond("/teams/games?team_id=ivy&source=local", { games, matching_games: 3, total_games: 3 });
  openAddPage();
  const results = within(await screen.findByRole("list", { name: "Games in your Library" }));
  expect(results.getAllByRole("link")).toHaveLength(3);
  const tiles = screen.getAllByRole("button", { name: /Ascent/i }).filter(button => button.hasAttribute("aria-pressed"));
  expect(tiles).toHaveLength(1);
  expect(tiles[0]).toHaveTextContent(/^Ascent3 games/);
});

it("keeps showing more games while the end of the list stays in view", async () => {
  const scrolling = watchScrolling();
  const team = { id: "ivy", name: "Ivy", missing: {} };
  const other = { id: "oak", name: "Oak", missing: {} };
  respond("/teams?source=local", { teams: [team, other] });
  const games = Array.from({ length: 30 }, (_, index) => ({
    game: { ...game, id: `invented:${index}`, teams: [{ ...team, rounds_won: 13 }, { ...other, rounds_won: 5 }] },
    outcome: "win", missing: {},
  }));
  respond("/teams/games?team_id=ivy&source=local", { games, matching_games: 30, total_games: 30 });
  openAddPage();
  const results = within(await screen.findByRole("list", { name: "Games in your Library" }));
  expect(results.getAllByRole("link")).toHaveLength(10);
  // The end is still in view after cards 11 to 20 appear, so cards 21 to 30 follow without another scroll.
  await waitFor(() => expect(scrolling.watching()).toBe(1));
  await scrolling.holdEndInView();
  expect(results.getAllByRole("link")).toHaveLength(30);
  expect(screen.getByText("All 30 games shown")).toBeVisible();
  expect(scrolling.watching()).toBe(0);
});
