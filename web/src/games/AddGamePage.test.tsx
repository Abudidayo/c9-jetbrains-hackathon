import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../App";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";

vi.mock("../map", () => ({ mapImageUrl: vi.fn() }));

// Invented records for the add flow, used in the local app's mock API.
const game: components["schemas"]["Game"] = {
  ...inventedGame,
  source: "local",
  stage: "Practice Groups",
};
const existingGame = { ...game, id: "invented:another", map: "Haven" };
const importedGame = { ...game, added: true };
const selectedPath = "/practice/invented-games";
const jobPath = "/library/imports/practice-job";
const reviewPath = `/games/${encodeURIComponent(game.id)}`;
const replies = new Map<string, () => Response | Promise<Response>>();
const fetchApi = vi.fn<typeof fetch>();
const reason = "The file is missing rounds from the recorded game score.";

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
    ...overrides,
  } satisfies components["schemas"]["GameCheck"]);
}

function job(status: components["schemas"]["ImportJob"]["status"], message = "") {
  return { job_id: "practice-job", game_id: game.id, status, message } satisfies components["schemas"]["ImportJob"];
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
  respond("/library/imports", job("checking"), 202);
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
  expect(within(available).getByText("Not started")).toBeVisible();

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
  finishCheck(Response.json({ game, readable: true, already_in_library: false, message: "" }));

  expect(await screen.findByRole("heading", { name: "1 game found" })).toBeVisible();
  expect(screen.getByText("Ascent")).toBeVisible();
  expect(screen.getByText("1 Jan 2030")).toBeVisible();
  expect(screen.getByRole("group", { name: "Stage: Practice Groups" })).toHaveTextContent("Groups");
  expect(screen.getByText("Invented scrim")).toBeInTheDocument();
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

it.each([false, true])("shows an unreadable Library copy without a review link (multiple: %s)", async (multiple) => {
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
});

it.each(["Open game", "Go to Library"])("shows checking, copying and success, then follows %s", async (action) => {
  respond(jobPath, job("copying"));
  respond(reviewPath, {
    game: importedGame,
    rounds: null,
    missing: { rounds: "Round records unavailable." },
  } satisfies components["schemas"]["GameDetail"]);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));

  expect(screen.getByText("Checking the game...")).toBeVisible();
  expect(await screen.findByText("Copying it into your Library...")).toBeVisible();
  respond("/games", { games: [importedGame], unreadable: [] });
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
  expect(requestsFor("/games")).toHaveLength(1);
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

it("offers to retry the add when the job and Library copy are both missing", async () => {
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  const user = await findGames();
  await user.click(await screen.findByRole("button", { name: "Add to Library" }));
  expect(await screen.findByText(
    "The add stopped because the local match service restarted. Your Library has not changed.",
  )).toBeVisible();
  expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  expect(requestsFor("/library/check")).toHaveLength(2);
});

it("shows success when the service lost the job after saving the copy", async () => {
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  const user = await findGames();
  const add = await screen.findByRole("button", { name: "Add to Library" });
  checked({ already_in_library: true });
  await user.click(add);

  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(screen.getByRole("link", { name: "Open game" })).toHaveAttribute("href", `/library${reviewPath}`);
  expect(screen.getByRole("link", { name: "Go to Library" })).toHaveAttribute("href", "/library");
  expect(requestsFor("/library/check").map((request) => JSON.parse(String(request?.body)))).toEqual([
    { path: selectedPath },
    { path: selectedPath, game_id: game.id },
  ]);
});

it("retries the selection check when progress and the first recheck are unavailable", async () => {
  respond(jobPath, { detail: "This add request could not be found." }, 404);
  const user = await findGames();
  const add = await screen.findByRole("button", { name: "Add to Library" });
  respond("/library/check", { detail: "Temporarily unavailable." }, 503);
  await user.click(add);

  const retry = await screen.findByRole("button", { name: "Check progress again" });
  expect(screen.getByText("Could not check progress.")).toBeVisible();
  checked({ already_in_library: true });
  await user.click(retry);
  expect(await screen.findByText("Added to your Library")).toBeVisible();
  expect(requestsFor("/library/check").slice(1).map((request) => JSON.parse(String(request?.body)))).toEqual([
    { path: selectedPath, game_id: game.id },
    { path: selectedPath, game_id: game.id },
  ]);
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
