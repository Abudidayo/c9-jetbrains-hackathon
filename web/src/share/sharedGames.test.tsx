import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { SessionContext } from "../auth/session";
import { LibraryPage } from "../games/GamePages";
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

type Shared = components["schemas"]["SharedGame"];
const theirs = room({ id: "room-theirs", game_id: shared.id, role: "view", owner: "Invented Owner", members: [] });

/** The hosted Library as the service answers it: the coach's own games, then those shared with them, by room. */
function hostedLibrary(games: Game[]) {
  return (init?: RequestInit) => {
    const sharedGames: Shared[] = JSON.parse(String(init?.body)).shared ?? [];
    const rooms = sharedGames.map(({ room: id, game_id, status }) => (
      { game: games.find(({ id: game }) => game === game_id)!, room: id, status, missing: {} }
    ));
    const list = library(games);
    return Response.json({
      ...list, games: [...list.games, ...rooms], matching_games: games.length + rooms.length,
      total_games: games.length + sharedGames.length,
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
  expect(service.called("POST", "/library/games")[0].body).toMatchObject({
    shared: [{ room: "room-theirs", game_id: shared.id, status: "In progress" }],
  });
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
    search: "Bind", shared: [{ room: "room-theirs", game_id: shared.id, status: "Not started" }],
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
