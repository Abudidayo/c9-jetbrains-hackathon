import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { SessionContext } from "../auth/session";
import { LibraryPage } from "../games/GamePages";
import { GameListHistory } from "../games/gameListAddress";
import { watchScrolling } from "../games/scrollWatch.testing";
import { TeamGames } from "../games/TeamGames";
import userEvent from "@testing-library/user-event";
import { coach, nothingSaved, room, standIn } from "./data.testing";
import { keepRoom, keptRooms } from "./roomStore";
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

function openLibrary(source: "invented" | "local", path = "/library") {
  render(
    <MemoryRouter initialEntries={[path]}>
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

type Shared = components["schemas"]["SharedGame"];
const theirs = room({ id: "room-theirs", game_id: shared.id, role: "view", owner: "Invented Owner", members: [] });

/**
 * The hosted Library as the service answers it: the coach's own games, then those shared with them, by room, searched
 * by map, filtered by evaluation and paged.
 */
function hostedLibrary(games: Game[]) {
  return (init?: RequestInit) => {
    const query = JSON.parse(String(init?.body));
    const sharedGames: Shared[] = query.shared ?? [];
    const own = games.map((game) => ({ game, status: query.statuses?.[game.id] ?? "Not started", missing: {} }));
    const rooms = sharedGames.map(({ room: id, game_id, status }) => (
      { game: games.find(({ id: game }) => game === game_id)!, room: id, status, missing: {} }
    ));
    const words = String(query.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const matching = [...own, ...rooms].filter(({ game, status }) => (!query.evaluation || status === query.evaluation)
      && words.every((word) => game.map?.toLowerCase().includes(word)));
    const offset = query.offset ?? 0;
    return Response.json({
      ...library([]), games: matching.slice(offset, offset + (query.limit ?? matching.length)),
      matching_games: matching.length, total_games: own.length + rooms.length,
    });
  };
}

it("lists a game someone shared on the hosted site with their bubble, opening in their copy", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  service.on("POST", "/library/games", hostedLibrary([own, shared]));
  service.on("GET", "/rooms", [room({ id: "room-mine", game_id: own.id }), theirs]);
  service.on("GET", "/rooms/room-theirs/evaluation", {
    schema_version: 1, updated_at: "2030-01-01T00:00:00Z", status: "In progress", content: { title: "", blocks: [] },
  });
  service.on("GET", "/rooms/room-mine/evaluation", nothingSaved);
  openLibrary("invented");
  const sharedCard = await screen.findByRole("link", { name: /shared by Invented Owner/ });
  const grid = screen.getByRole("list", { name: "Games" });
  expect(within(grid).getAllByRole("link")).toHaveLength(3);
  expect(screen.getByRole("status")).toHaveTextContent("3 games");
  // Without the evaluation filter the list doesn't depend on the statuses, so a status read later loads nothing again.
  expect(service.called("POST", "/library/games")[0].body).toMatchObject({
    shared: [{ room: "room-theirs", game_id: shared.id, status: null }],
  });
  expect(service.called("POST", "/library/games")).toHaveLength(1);
  expect(sharedCard).toHaveAttribute("href", `/library/games/${shared.id}?room=room-theirs`);
  expect(sharedCard).toHaveTextContent("Bind");
  expect(sharedCard).toHaveTextContent("Drafting");
  expect(within(sharedCard).getByText("I", { selector: "[aria-hidden='true']" })).toBeVisible();
  // The person's own shared game has no bubble: it is theirs.
  expect(within(grid).getAllByRole("link", { name: /shared by/ })).toHaveLength(1);
  // The coach's own card of the same game opens their own copy.
  expect(within(grid).getByRole("link", { name: /^(?!.*shared by).*Bind/ })).toHaveAttribute("href", `/library/games/${shared.id}`);
});

it("searches a game someone shared on the hosted site with the rest, and counts it", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const user = userEvent.setup();
  const service = standIn();
  service.on("GET", "/rooms", [theirs]);
  service.on("GET", "/rooms/room-theirs/evaluation", nothingSaved);
  service.on("POST", "/library/games", (init) => {
    const { search } = JSON.parse(String(init?.body));
    if (!search) return hostedLibrary([own, shared])(init);
    // The service found only the shared copy.
    return Response.json({
      ...library([]), matching_games: 1, total_games: 3,
      games: [{ game: shared, room: "room-theirs", status: "Not started", missing: {} }],
    });
  });
  openLibrary("invented");
  await screen.findByRole("link", { name: /shared by Invented Owner/ });
  await user.type(screen.getByRole("searchbox", { name: "Search games" }), "Bind");
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("1 of 3 games"));
  const grid = screen.getByRole("list", { name: "Games" });
  expect(within(grid).getAllByRole("link")).toHaveLength(1);
  expect(within(grid).getByRole("link", { name: /shared by Invented Owner/ })).toBeVisible();
  expect(service.called("POST", "/library/games").at(-1)?.body).toMatchObject({
    search: "Bind", shared: [{ room: "room-theirs", game_id: shared.id, status: null }],
  });
});

it("drops a game the coach was taken out of, kept by the tab, on the hosted site", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  keepRoom(theirs);
  const service = standIn();
  service.on("GET", "/rooms", []);
  service.on("GET", "/rooms/room-theirs/evaluation", { detail: "That game is no longer shared with you." }, 403);
  service.on("POST", "/library/games", hostedLibrary([own]));
  openLibrary("invented");
  await screen.findByRole("link", { name: /Haven/ });
  expect(screen.queryByRole("link", { name: /shared by/ })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("1 game");
  expect(keptRooms()).toEqual([]);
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
  // The bubble comes onto the cards already there: the list isn't asked for again, which would put new cards in place.
  expect(service.called("POST", "/library/games")).toHaveLength(1);
});

it("forgets what it read again for one person once they sign out", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const service = standIn();
  service.on("POST", "/library/games", library([own]));
  service.on("GET", "/rooms", [room({ id: "room-mine", game_id: own.id })]);
  service.on("GET", "/rooms/room-mine/evaluation", {
    schema_version: 1, updated_at: "2030-01-01T00:00:00Z", status: "Done", content: { title: "", blocks: [] },
  });
  const page = (who: typeof coach | null) => (
    <MemoryRouter initialEntries={["/library"]}>
      <SessionContext.Provider value={{ coach: who, setCoach: () => {} }}>
        <LibraryPage sampleDataLoaded canAddGames={false} />
      </SessionContext.Provider>
    </MemoryRouter>
  );
  const { rerender } = render(page(coach));
  const card = () => screen.findByRole("link", { name: /Haven/ });
  await card();
  await act(async () => { vi.advanceTimersByTime(readAgainEvery); });
  await waitFor(async () => expect(await card()).toHaveTextContent("Locked in"));
  service.on("GET", "/rooms", () => Response.json({ detail: "Sign in." }, { status: 401 }));
  rerender(page(null));
  await waitFor(async () => expect(await card()).not.toHaveTextContent("Locked in"));
});

it("shows nothing of the last person's list while the next one's loads", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  service.on("POST", "/library/games", hostedLibrary([own, shared]));
  service.on("GET", "/rooms", [theirs]);
  service.on("GET", "/rooms/room-theirs/evaluation", nothingSaved);
  const page = (who: typeof coach | null) => (
    <MemoryRouter initialEntries={["/library"]}>
      <SessionContext.Provider value={{ coach: who, setCoach: () => {} }}>
        <LibraryPage sampleDataLoaded canAddGames={false} />
      </SessionContext.Provider>
    </MemoryRouter>
  );
  const { rerender } = render(page(coach));
  await screen.findByRole("link", { name: /shared by Invented Owner/ });
  service.on("GET", "/rooms", []);
  // As the page does when someone else signs in.
  window.sessionStorage.clear();
  rerender(page({ ...coach, email: "next@example.com" }));
  expect(screen.queryByRole("link", { name: /Haven|Bind/ })).not.toBeInTheDocument();
  expect(await screen.findByText("2 games")).toBeVisible();
  // What anyone may see stays on screen while the person signing in gets their own.
  rerender(page(null));
  await screen.findByText("2 games");
  rerender(page(coach));
  expect(screen.getAllByRole("link", { name: /Haven|Bind/ })).toHaveLength(2);
  await screen.findByText("2 games");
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
    service.on("POST", "/library/games", hostedLibrary([own, shared]));
    service.on("GET", "/rooms", [theirs]);
    let status: components["schemas"]["EvaluationStatus"] = "Done";
    service.on("GET", "/rooms/room-theirs/evaluation", () => Response.json(evaluation(status)));
    openLibrary("invented");
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    await waitFor(() => expect(card).toHaveTextContent("Locked in"));

    status = "In progress";
    await act(async () => { vi.advanceTimersByTime(readAgainEvery); });
    await waitFor(() => expect(card).toHaveTextContent("Drafting"));
  });

  it("drops a shared game's card on the hosted site once the coach is taken out of it", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const service = standIn();
    service.on("POST", "/library/games", hostedLibrary([own, shared]));
    service.on("GET", "/rooms", [theirs]);
    let taken = false;
    service.on("GET", "/rooms/room-theirs/evaluation", () => taken
      ? Response.json({ detail: "That game is no longer shared with you." }, { status: 403 })
      : Response.json(evaluation("Done")));
    openLibrary("invented");
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    expect(screen.getByRole("status")).toHaveTextContent("3 games");

    taken = true;
    await act(async () => { vi.advanceTimersByTime(readAgainEvery); });
    await waitFor(() => expect(card).not.toBeInTheDocument());
    expect(screen.getByRole("status")).toHaveTextContent("2 games");
    expect(screen.queryByRole("link", { name: /shared by/ })).toBeNull();
    expect(keptRooms()).toEqual([]);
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

describe("shared games and their statuses", () => {
  const evaluation = (status: components["schemas"]["EvaluationStatus"]) => ({
    schema_version: 1, updated_at: "2030-01-01T00:00:00Z", status, content: { title: "", blocks: [] },
  });
  const count = () => screen.getByRole("status");
  const readAgain = () => act(async () => { vi.advanceTimersByTime(readAgainEvery); });
  /** An answer the test gives when it likes, as from a slow connection. */
  function later() {
    let give: (response: Response) => void = () => {};
    const answer = new Promise<Response>((resolve) => { give = resolve; });
    return { answer, give };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });

  it("moves a shared game out of the Drafting filter once someone locks it in, and shows it under Locked in", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const user = userEvent.setup();
    const service = standIn();
    service.on("POST", "/library/games", hostedLibrary([own, shared]));
    service.on("GET", "/rooms", [theirs]);
    let status: components["schemas"]["EvaluationStatus"] = "In progress";
    service.on("GET", "/rooms/room-theirs/evaluation", () => Response.json(evaluation(status)));
    openLibrary("invented", "/library?evaluation=In+progress");
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    expect(count()).toHaveTextContent("1 of 3 games");

    status = "Done";
    await readAgain();
    await waitFor(() => expect(card).not.toBeInTheDocument());
    expect(count()).toHaveTextContent("0 of 3 games");

    await user.click(screen.getByRole("button", { name: /Sort and filter/ }));
    await user.click(screen.getByRole("button", { name: "Locked in" }));
    const locked = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    expect(locked).toHaveTextContent("Locked in");
    await waitFor(() => expect(count()).toHaveTextContent("1 of 3 games"));
  });

  it("lists the rest of the Library while a shared game's status is slow to come", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const service = standIn();
    service.on("POST", "/library/games", hostedLibrary([own, shared]));
    service.on("GET", "/rooms", [theirs]);
    const slow = later();
    service.on("GET", "/rooms/room-theirs/evaluation", () => slow.answer);
    openLibrary("invented");
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    expect(screen.getByRole("link", { name: /Haven/ })).toBeVisible();
    expect(screen.getByRole("searchbox", { name: "Search games" })).toBeVisible();
    expect(count()).toHaveTextContent("3 games");
    // No status yet rather than a wrong one.
    expect(card).not.toHaveTextContent(/Drafting|Locked in|unavailable/);

    await act(async () => slow.give(Response.json(evaluation("Done"))));
    await waitFor(() => expect(card).toHaveTextContent("Locked in"));
  });

  it("lets a slow read of a shared game's status finish instead of starting it again", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const service = standIn();
    service.on("POST", "/library/games", hostedLibrary([own, shared]));
    service.on("GET", "/rooms", [theirs]);
    const reads: { signal?: AbortSignal | null; give: (response: Response) => void }[] = [];
    service.on("GET", "/rooms/room-theirs/evaluation", (init) => {
      const read = later();
      reads.push({ signal: init?.signal, give: read.give });
      // The first answer comes at once, the later ones slowly.
      if (reads.length === 1) read.give(Response.json(evaluation("In progress")));
      return read.answer;
    });
    openLibrary("invented");
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    await waitFor(() => expect(card).toHaveTextContent("Drafting"));
    expect(reads).toHaveLength(1);

    // Someone locks it in, and the answer takes longer than two reads again.
    await readAgain();
    await waitFor(() => expect(reads).toHaveLength(2));
    await readAgain();
    await readAgain();
    expect(reads).toHaveLength(2);
    expect(reads[1].signal?.aborted).toBe(false);
    await act(async () => reads[1].give(Response.json(evaluation("Done"))));
    await waitFor(() => expect(card).toHaveTextContent("Locked in"));
  });

  it("reads the list of shared games again by itself when it couldn't be read", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const service = standIn();
    service.on("POST", "/library/games", hostedLibrary([own, shared]));
    let failing = true;
    service.on("GET", "/rooms", () => failing
      ? Response.json({ detail: "Temporarily unavailable" }, { status: 503 })
      : Response.json([theirs]));
    service.on("GET", "/rooms/room-theirs/evaluation", () => Response.json(evaluation("In progress")));
    openLibrary("invented");
    await screen.findByRole("link", { name: /Haven/ });
    expect(screen.queryByRole("link", { name: /shared by/ })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    failing = false;
    await readAgain();
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    await waitFor(() => expect(card).toHaveTextContent("Drafting"));
    expect(count()).toHaveTextContent("3 games");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says in red when the list of shared games keeps failing, and tries again when asked", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const user = userEvent.setup();
    const service = standIn();
    service.on("POST", "/library/games", hostedLibrary([own, shared]));
    let failing = true;
    service.on("GET", "/rooms", () => failing
      ? Response.json({ detail: "Temporarily unavailable" }, { status: 503 })
      : Response.json([theirs]));
    service.on("GET", "/rooms/room-theirs/evaluation", () => Response.json(evaluation("In progress")));
    openLibrary("invented");
    await screen.findByRole("link", { name: /Haven/ });
    await readAgain();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Shared games could not be loaded.");
    expect(alert).toHaveClass("form-error");

    failing = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /shared by Invented Owner/ })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("keeps a shared game's status when the status of the coach's own copy can't be read", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const service = standIn();
    service.on("POST", "/library/games", hostedLibrary([own, shared]));
    service.on("GET", "/rooms", [room({ id: "room-mine", game_id: shared.id }), theirs]);
    service.on("GET", "/rooms/room-mine/evaluation", { detail: "The saved work could not be read." }, 400);
    service.on("GET", "/rooms/room-theirs/evaluation", () => Response.json(evaluation("Done")));
    openLibrary("invented", "/library?evaluation=Done");
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    expect(card).toHaveTextContent("Locked in");
    expect(service.called("POST", "/library/games").at(-1)?.body).toMatchObject({
      evaluation: "Done", shared: [{ room: "room-theirs", status: "Done" }],
    });
  });

  it("counts a shared game out of sight out once the coach is taken out of it, with a search on", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const user = userEvent.setup();
    const service = standIn();
    service.on("POST", "/library/games", hostedLibrary([own, shared]));
    const other = room({ id: "room-other", game_id: own.id, role: "edit", owner: "Invented Owner", members: [] });
    let rooms = [theirs, other];
    service.on("GET", "/rooms", () => Response.json(rooms));
    service.on("GET", "/rooms/room-theirs/evaluation", () => Response.json(evaluation("In progress")));
    // The tab keeps a shared game over a restart of the hosted site, so a game missing from the list is asked for.
    service.on("GET", "/rooms/room-other/evaluation", () => rooms.includes(other)
      ? Response.json(evaluation("In progress"))
      : Response.json({ detail: "That game is no longer shared with you." }, { status: 403 }));
    openLibrary("invented");
    await screen.findByRole("link", { name: /shared by Invented Owner.*Bind|Bind.*shared by Invented Owner/ });
    await user.type(screen.getByRole("searchbox", { name: "Search games" }), "Bind");
    await waitFor(() => expect(count()).toHaveTextContent("2 of 4 games"));

    rooms = [theirs];
    await readAgain();
    await waitFor(() => expect(count()).toHaveTextContent("2 of 3 games"));
  });

  it("brings back a shared game the coach is invited to again while the Library is open", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const service = standIn();
    service.on("POST", "/library/games", hostedLibrary([own, shared]));
    let taken = false;
    // The coach still shares a game of their own, so the Library goes on reading.
    service.on("GET", "/rooms", () => Response.json([room({ id: "room-mine", game_id: own.id }), ...taken ? [] : [theirs]]));
    service.on("GET", "/rooms/room-mine/evaluation", nothingSaved);
    service.on("GET", "/rooms/room-theirs/evaluation", () => taken
      ? Response.json({ detail: "That game is no longer shared with you." }, { status: 403 })
      : Response.json(evaluation("Done")));
    openLibrary("invented");
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });

    taken = true;
    await readAgain();
    await waitFor(() => expect(card).not.toBeInTheDocument());
    expect(count()).toHaveTextContent("2 games");

    taken = false;
    await readAgain();
    const again = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    await waitFor(() => expect(again).toHaveTextContent("Locked in"));
    expect(count()).toHaveTextContent("3 games");
  });

  it("drops a game from the coach's own service once the person invited to it is taken out", async () => {
    const service = standIn();
    const local = { ...shared, source: "local" as const };
    let rooms = [room({ id: "room-theirs", game_id: local.id, role: "view", owner: "Invented Owner", members: [] })];
    // Someone invited sees only the games shared with them.
    service.on("POST", "/library/games", () => Response.json(library(rooms.length ? [local] : [])));
    service.on("GET", "/work/my-team", { detail: "No saved work here yet." }, 404);
    service.on("GET", "/work/evaluation-statuses", {});
    service.on("GET", "/rooms", () => Response.json(rooms));
    openLibrary("local");
    const card = await screen.findByRole("link", { name: /shared by Invented Owner/ });
    expect(service.called("POST", "/library/games")).toHaveLength(1);

    rooms = [];
    await readAgain();
    await waitFor(() => expect(card).not.toBeInTheDocument());
    expect(screen.getByText("No games in the Library yet.")).toBeVisible();
  });
});

describe("My team", () => {
  const evaluation = (status: components["schemas"]["EvaluationStatus"]) => ({
    schema_version: 1, updated_at: "2030-01-01T00:00:00Z", status, content: { title: "", blocks: [] },
  });
  const team = { id: "team-invented", name: "Invented Team", missing: {} };
  const overview = {
    team, opponents: [], maps: [], missing: {},
    game_list: { games: [{ game: own, outcome: "win", missing: {} }], matching_games: 1, total_games: 1 },
  } as unknown as components["schemas"]["TeamOverview"];

  function openMyTeam(source: "invented" | "local") {
    render(
      <MemoryRouter initialEntries={["/my-team"]}>
        <SessionContext.Provider value={{ coach, setCoach: () => {} }}>
          <TeamGames overview={overview} labels={new Map()} source={source} canAddGames={false} readyToRestore />
        </SessionContext.Provider>
      </MemoryRouter>,
    );
    return screen.findByRole("link", { name: /Haven/ });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  });

  it("shows the status of the coach's shared game on the hosted site, and follows it", async () => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    const service = standIn();
    service.on("GET", "/rooms", [room({ id: "room-mine", game_id: own.id })]);
    let status: components["schemas"]["EvaluationStatus"] = "Done";
    service.on("GET", "/rooms/room-mine/evaluation", () => Response.json(evaluation(status)));
    const card = await openMyTeam("invented");
    await waitFor(() => expect(card).toHaveTextContent("Locked in"));

    status = "In progress";
    await act(async () => { vi.advanceTimersByTime(readAgainEvery); });
    await waitFor(() => expect(card).toHaveTextContent("Drafting"));
  });

  it("follows a status someone else changes on the coach's own service", async () => {
    const service = standIn();
    const local = { ...own, source: "local" as const };
    service.on("GET", "/rooms", [room({ id: "room-mine", game_id: local.id })]);
    let status: components["schemas"]["EvaluationStatus"] = "In progress";
    service.on("GET", "/work/evaluation-statuses", () => Response.json({ [local.id]: status }));
    const card = await openMyTeam("local");
    await waitFor(() => expect(card).toHaveTextContent("Drafting"));

    status = "Done";
    await act(async () => { vi.advanceTimersByTime(readAgainEvery); });
    await waitFor(() => expect(card).toHaveTextContent("Locked in"));
  });
});

it("goes back to the same place in a long Library after locking in a shared game near its end", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  vi.stubGlobal("scrollTo", vi.fn());
  const scrolling = watchScrolling();
  const user = userEvent.setup();
  const many = Array.from({ length: 25 }, (_, index) => ({
    ...own, id: `invented.${index}`, started_at: new Date(Date.UTC(2030, 0, 30 - index)).toISOString(),
  }));
  const last = room({ id: "room-last", game_id: many[24].id, role: "edit", owner: "Invented Owner", members: [] });
  const service = standIn();
  service.on("POST", "/library/games", hostedLibrary(many));
  service.on("GET", "/rooms", [last]);
  let status: components["schemas"]["EvaluationStatus"] = "In progress";
  service.on("GET", "/rooms/room-last/evaluation", () => Response.json({
    schema_version: 1, updated_at: "2030-01-01T00:00:00Z", status, content: { title: "", blocks: [] },
  }));
  function Game() {
    const navigate = useNavigate();
    return <button type="button" onClick={() => navigate(-1)}>Back</button>;
  }
  render(
    <GameListHistory value={new Map()}>
      <MemoryRouter initialEntries={["/library"]}>
        <SessionContext.Provider value={{ coach, setCoach: () => {} }}>
          <Routes>
            <Route path="/library" element={<LibraryPage sampleDataLoaded canAddGames={false} />} />
            <Route path="/library/games/:id" element={<Game />} />
          </Routes>
        </SessionContext.Provider>
      </MemoryRouter>
    </GameListHistory>,
  );
  const grid = () => screen.getByRole("list", { name: "Games" });
  await waitFor(() => expect(within(grid()).getAllByRole("link")).toHaveLength(24));
  await scrolling.reachEnd();
  await user.click(await screen.findByRole("link", { name: /shared by Invented Owner/ }));

  status = "Done";
  await user.click(await screen.findByRole("button", { name: "Back" }));
  await waitFor(() => expect(within(grid()).getAllByRole("link")).toHaveLength(26));
  expect(grid()).toHaveAttribute("data-returned", "true");
});
