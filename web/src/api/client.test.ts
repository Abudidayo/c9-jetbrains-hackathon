import { afterEach, beforeEach, expect, expectTypeOf, it, vi } from "vitest";
import { ApiError, getGame, getMyTeam, getRound, listGames, saveMyTeam } from "./client";
import { inventedGame, inventedGameList } from "./fixtures";
import type { components } from "./schema";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

it("loads the game list through the relative API prefix", async () => {
  fetchMock.mockResolvedValue(Response.json(inventedGameList));

  await expect(listGames()).resolves.toEqual(inventedGameList);
  expect(fetchMock).toHaveBeenCalledWith("/api/games", { signal: undefined });
});

it("encodes the game ID and preserves a missing round list", async () => {
  const detail = {
    game: inventedGame,
    rounds: null,
    missing: { rounds: "No round records were available for this game." },
  } satisfies components["schemas"]["GameDetail"];
  fetchMock.mockResolvedValue(Response.json(detail));

  await expect(getGame(inventedGame.id)).resolves.toEqual(detail);
  expect(fetchMock).toHaveBeenCalledWith("/api/games/invented%3Apractice%23one", { signal: undefined });
});

it("loads one round and forwards cancellation to fetch", async () => {
  const timeline = {
    game_id: inventedGame.id,
    round_number: 2,
    players: [],
    events: [],
    missing: {},
  } satisfies components["schemas"]["Timeline"];
  fetchMock.mockResolvedValue(Response.json(timeline));
  const { signal } = new AbortController();

  await expect(getRound(inventedGame.id, 2, signal)).resolves.toEqual(timeline);
  expect(fetchMock).toHaveBeenCalledWith("/api/games/invented%3Apractice%23one/rounds/2", { signal });
});

it.each([
  { status: 404, detail: "Game not found." },
  { status: 503, detail: "The local match feed could not be read." },
])("preserves the service message for HTTP $status", async ({ status, detail }) => {
  const error = { detail } satisfies components["schemas"]["ErrorResponse"];
  fetchMock.mockResolvedValue(Response.json(error, { status }));

  const request = getGame(inventedGame.id);
  await expect(request).rejects.toBeInstanceOf(ApiError);
  await expect(request).rejects.toMatchObject({ message: detail, status });
});

it("gives a readable fallback for a non-JSON HTTP error", async () => {
  fetchMock.mockResolvedValue(new Response("Internal Server Error", { status: 500 }));

  await expect(listGames()).rejects.toMatchObject({
    name: "ApiError",
    message: "The match service request failed (HTTP 500).",
    status: 500,
  });
});

it("tells the caller to start the service after a Vite proxy failure", async () => {
  fetchMock.mockResolvedValue(new Response(null, { status: 502 }));

  await expect(listGames()).rejects.toMatchObject({
    message: "Could not reach the local match service. Check that it is running.",
    status: 502,
  });
});

it("gives the same guidance after a network failure", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

  await expect(listGames()).rejects.toMatchObject({
    message: "Could not reach the local match service. Check that it is running.",
    status: null,
  });
});

it("reports a malformed successful response as unreadable", async () => {
  fetchMock.mockResolvedValue(new Response("<html></html>"));

  await expect(listGames()).rejects.toMatchObject({
    message: "The match service returned an unreadable response.",
    status: 200,
  });
});

it("saves the invented team selection with an empty 204 response", async () => {
  const team = { team_id: "invented-practice-team" } satisfies components["schemas"]["MyTeam"];
  const { signal } = new AbortController();
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

  const saved = saveMyTeam(team, signal);
  expectTypeOf(saved).toEqualTypeOf<Promise<void>>();
  await expect(saved).resolves.toBeUndefined();
  expect(fetchMock).toHaveBeenCalledWith("/api/work/my-team", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(team),
    signal,
  });
});

it("loads the invented team selection from a 200 JSON response", async () => {
  const team = { team_id: "invented-practice-team" } satisfies components["schemas"]["MyTeam"];
  fetchMock.mockResolvedValue(Response.json(team));

  const loaded = getMyTeam();
  expectTypeOf(loaded).toEqualTypeOf<Promise<components["schemas"]["MyTeam"]>>();
  await expect(loaded).resolves.toEqual(team);
  expect(fetchMock).toHaveBeenCalledWith("/api/work/my-team", { signal: undefined });
});
