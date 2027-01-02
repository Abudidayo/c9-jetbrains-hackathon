import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  addLibraryGame,
  ApiError,
  askLittleHomie,
  checkLibraryGame,
  getEconomy,
  getGame,
  getGameDuels,
  getGameHeatmap,
  getGameUtility,
  getGameWork,
  getHeatmap,
  getMyTeam,
  getRound,
  getTeamOverview,
  inviteMember,
  listGames,
  listLibraryGames,
  listLibraryTeams,
  listTeamGames,
  sampleWaiting,
  signIn,
  signOut,
  createAccount,
  forgotPassword,
  saveEvaluation,
  saveGameWork,
  saveMyTeam,
} from "./client";
import { inventedGame, inventedGameList } from "./fixtures";
import type { components } from "./schema";

const fetchMock = vi.fn<typeof fetch>();

// An invented team with no games yet.
const noTeamGames = { games: [], matching_games: 0, total_games: 0 } satisfies components["schemas"]["TeamGames"];
const emptyOverview = {
  team: { id: "invented-blue", name: "Invented Blue", missing: {} },
  record: { wins: null, losses: null, scored_games: 0, missing: {} },
  recent: { games: null, shown_games: 0, dated_games: 0, undated_games: 0, total_games: 0, missing: {} },
  players: null,
  games_with_players: 0,
  games_checked: 0,
  games_unreadable: 0,
  opponents: [],
  maps: [],
  game_list: noTeamGames,
  missing: {},
} satisfies components["schemas"]["TeamOverview"];

const libraryQuery = { source: "local", search: "", order: "newest", offset: 0 } as const;
const emptyLibrary = {
  games: [], matching_games: 0, total_games: 0, teams: [], maps: [], unreadable: [], unreadable_games: 0,
} satisfies components["schemas"]["LibraryGames"];

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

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

it("reads a round's clock, takes a round from a service without one, and refuses a clock it can't read", async () => {
  // An invented round whose barriers drop 5 seconds in and which ends at 0:40.
  const round = {
    number: 1, started_at: "2030-01-01T12:00:00Z", ended_at: "2030-01-01T12:00:40Z", winner_team_id: null,
    end_reason: null, teams: [], score_after: null, missing: {},
  } satisfies components["schemas"]["Round"];
  const clock = {
    round_seconds: 100, spike_seconds: 45, stretches: [
      { shows: "buy_phase", starts: 0, zero_at: 5, unknown: null },
      { shows: "round", starts: 5, zero_at: 105, unknown: null },
      { shows: "round_over", starts: 40, zero_at: null, unknown: null },
    ],
  } satisfies components["schemas"]["RoundClock"];
  const detail = (rounds: unknown[]) => ({ game: inventedGame, rounds, missing: {} });
  for (const rounds of [[{ ...round, clock }], [round], [{ ...round, clock: null }]]) {
    fetchMock.mockResolvedValueOnce(Response.json(detail(rounds)));
    await expect(getGame(inventedGame.id)).resolves.toEqual(detail(rounds));
  }
  for (const unreadable of [{ ...clock, stretches: [{ shows: "overtime", starts: 0, zero_at: null, unknown: null }] },
    { ...clock, stretches: [{ ...clock.stretches[0], zero_at: "0:05" }] }, { ...clock, spike_seconds: null }]) {
    fetchMock.mockResolvedValueOnce(Response.json(detail([{ ...round, clock: unreadable }])));
    await expect(getGame(inventedGame.id)).rejects.toBeInstanceOf(ApiError);
  }
});

it("loads the economy of one game through the encoded game ID", async () => {
  const economy = {
    game_id: inventedGame.id,
    counted_over: "each team's total at the end of the buy phase, one entry per team per round",
    rule: { pistol_rounds: [1, 13], full_buy_from: 17500, half_buy_from: 10000, summary: "Invented rule summary." },
    kinds: ["pistol", "full buy", "half buy", "eco"],
    team_ids: [],
    buys: [],
    missing: {},
  } satisfies components["schemas"]["Economy"];
  fetchMock.mockResolvedValue(Response.json(economy));

  await expect(getEconomy(inventedGame.id)).resolves.toEqual(economy);
  expect(fetchMock).toHaveBeenCalledWith("/api/games/invented%3Apractice%23one/stats/economy", { signal: undefined });

  fetchMock.mockResolvedValueOnce(Response.json({ ...economy, buys: undefined }));
  await expect(getEconomy(inventedGame.id)).rejects.toThrow("unreadable response");
  fetchMock.mockResolvedValueOnce(Response.json({ ...economy, buys: null }));
  await expect(getEconomy(inventedGame.id)).resolves.toMatchObject({ buys: null });
});

it.each([
  ["the round", () => getRound(inventedGame.id, 1)],
  ["the economy", () => getEconomy(inventedGame.id)],
  ["the duels", () => getGameDuels(inventedGame.id)],
  ["one game's heatmap", () => getGameHeatmap(inventedGame.id, {})],
  ["several games' heatmap", () => getHeatmap([inventedGame.id], {})],
  ["the utility", () => getGameUtility(inventedGame.id, {})],
] as const)("reports an incomplete answer for %s", async (_name, load) => {
  fetchMock.mockResolvedValueOnce(Response.json({}));
  await expect(load()).rejects.toMatchObject({ status: 200, message: expect.stringContaining("unreadable response") });
});

it.each(["academy/games", "..", "50% & more?"])("sends the team ID %j whole, as a query parameter", async (teamId) => {
  fetchMock.mockImplementation(async (url) => Response.json(
    String(url).startsWith("/api/teams/overview") ? emptyOverview : noTeamGames,
  ));
  const sent = new URLSearchParams({ team_id: teamId, source: "local" });

  await getTeamOverview(teamId, "local");
  await listTeamGames(teamId, { source: "local", result: "win" });
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    `/api/teams/overview?${sent}`,
    `/api/teams/games?${sent}&result=win`,
  ]);
  for (const [url] of fetchMock.mock.calls) {
    expect(new URL(String(url), "http://127.0.0.1").searchParams.get("team_id")).toBe(teamId);
  }
});

it("loads one round and forwards cancellation to fetch", async () => {
  const timeline = {
    game_id: inventedGame.id,
    round_number: 2,
    players: [],
    events: [],
    alive: [], star_uses: [],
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

it.each([
  { kind: "the service's error", answer: () => Response.json({ detail: "Storage unavailable." }, { status: 503 }), fromService: true },
  { kind: "the service's refusal of a request", answer: () => Response.json({ detail: [] }, { status: 422 }), fromService: true },
  { kind: "a plain-text server error", answer: () => new Response("Internal Server Error", { status: 500 }), fromService: false },
  { kind: "a proxy error", answer: () => new Response(null, { status: 502 }), fromService: false },
  { kind: "no answer", answer: () => Promise.reject(new TypeError("Failed to fetch")), fromService: false },
])("says whether an error came from the service itself after $kind", async ({ answer, fromService }) => {
  fetchMock.mockImplementation(async () => answer());

  await expect(listGames()).rejects.toMatchObject({ name: "ApiError", fromService });
});

it("explains a 422 validation answer for an invalid game path", async () => {
  fetchMock.mockResolvedValue(Response.json({
    detail: [{ type: "string_too_short", loc: ["body", "path"], msg: "String should have at least 1 character", input: "" }],
  }, { status: 422 }));

  await expect(checkLibraryGame({ path: "" })).rejects.toMatchObject({
    message: "Enter the full path to a game file or folder.",
    status: 422,
    fromService: true,
  });
});

it("explains any other 422 validation answer in plain words", async () => {
  fetchMock.mockResolvedValue(Response.json({
    detail: [{ type: "missing", loc: ["body", "game_id"], msg: "Field required", input: {} }],
  }, { status: 422 }));

  await expect(checkLibraryGame({ path: "/invented/game" })).rejects.toMatchObject({
    message: "Some information was missing or invalid. Check the details and try again.",
    status: 422,
    fromService: true,
  });
});

it("gives a readable fallback for a non-JSON HTTP error", async () => {
  fetchMock.mockResolvedValue(new Response("Internal Server Error", { status: 500 }));

  await expect(listGames()).rejects.toMatchObject({
    name: "ApiError",
    message: "The local match service could not answer. Check that it is running, then try again.",
    status: 500,
  });
});

it("tells the caller to start the service after a Vite proxy failure", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "0");
  fetchMock.mockResolvedValue(new Response(null, { status: 502 }));

  await expect(listGames()).rejects.toMatchObject({
    message: "Could not reach the local match service. Check that it is running.",
    status: 502,
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

describe("hosted sample requests", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
    vi.useFakeTimers();
  });

  afterEach(() => vi.useRealTimers());

  it.each([502, 503, 504])("retries a plain HTTP %i after one second", async (status) => {
    fetchMock.mockResolvedValueOnce(new Response("Proxy unavailable", { status }))
      .mockResolvedValueOnce(Response.json(inventedGameList));

    const result = listGames();
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toEqual(inventedGameList);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries a network rejection", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(Response.json(inventedGameList));

    const result = listGames();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toEqual(inventedGameList);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([502, 503, 504])("preserves a service HTTP %i with detail without retrying", async (status) => {
    fetchMock.mockResolvedValue(Response.json({ detail: "Could not read the game." }, { status }));
    await expect(listGames()).rejects.toMatchObject({ message: "Could not read the game.", status, fromService: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends a question again while the service isn't up, but never once it may have been asked", async () => {
    const question = { question: "Invented?", team_id: "invented-blue" };
    const answer = { status: "answered", left_out: false };
    fetchMock.mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 })).mockResolvedValueOnce(Response.json(answer));
    const asked = askLittleHomie(inventedGame.id, question);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(asked).resolves.toEqual(answer);

    const lost = "The connection was lost before little homie answered. Try again in a minute.";
    fetchMock.mockReset().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(askLittleHomie(inventedGame.id, question)).rejects.toThrow(lost);
    fetchMock.mockResolvedValueOnce(new Response("Gateway Timeout", { status: 504 }));
    await expect(askLittleHomie(inventedGame.id, question)).rejects.toThrow(lost);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("doesn't say the sample game is getting ready while little homie answers", async () => {
    fetchMock.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(Response.json({ status: "answered" })), 8_000)));
    const asked = askLittleHomie(inventedGame.id, { question: "Invented?", team_id: "invented-blue" });
    await vi.advanceTimersByTimeAsync(7_000);
    expect(sampleWaiting.getSnapshot()).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(asked).resolves.toEqual({ status: "answered" });
  });

  it("never tells a judge to reload, which would lose their questions", async () => {
    fetchMock.mockImplementation(async () => new Response("Internal Server Error", { status: 500 }));
    await expect(askLittleHomie(inventedGame.id, { question: "Invented?", team_id: "invented-blue" }))
      .rejects.toThrow("Little homie can't be reached right now. Try again in a minute.");
    await expect(signIn({ email: "judge@example.test", password: "invented password" }))
      .rejects.toThrow("Could not sign in. Try again in a minute.");
  });

  it("says which account action failed", async () => {
    fetchMock.mockImplementation(async () => new Response("Internal Server Error", { status: 500 }));
    const details = { email: "judge@example.test", password: "invented password" };
    await expect(signOut()).rejects.toThrow("Could not sign out. Try again in a minute.");
    await expect(createAccount({ ...details, name: "Judge" })).rejects.toThrow("Could not create the account. Try again in a minute.");
    await expect(forgotPassword({ email: details.email })).rejects.toThrow("Could not send the reset link. Try again in a minute.");
  });

  it("aborts during a retry wait and clears the waiting count", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(async () => new Response(null, { status: 502 }));

    const rejected = expect(listGames(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(3_001);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sampleWaiting.getSnapshot()).toBe(1);
    controller.abort();
    await rejected;
    expect(sampleWaiting.getSnapshot()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("caps the waits at five seconds and gives up at two minutes", async () => {
    const started = Date.now();
    const attempts: number[] = [];
    fetchMock.mockImplementation(async () => {
      attempts.push(Date.now() - started);
      return new Response(null, { status: 502 });
    });

    const rejected = expect(listGames()).rejects.toMatchObject({
      name: "ApiError",
      message: "The sample game could not be loaded. Reload the page in a minute to try again.",
      status: 502,
    });
    await vi.advanceTimersByTimeAsync(120_000);
    await rejected;
    expect(attempts.slice(0, 6)).toEqual([0, 1_000, 3_000, 7_000, 12_000, 17_000]);
    expect(attempts.at(-1)).toBe(117_000);
    expect(sampleWaiting.getSnapshot()).toBe(0);
  });

  // A call that never answers ends only when its signal aborts, as a real fetch does.
  const hanging = (_url: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });

  it("stops a call still hanging at two minutes and says to reload", async () => {
    fetchMock.mockImplementation(hanging);
    const rejected = expect(listGames()).rejects.toMatchObject({
      name: "ApiError",
      message: "The sample game could not be loaded. Reload the page in a minute to try again.",
      status: null,
    });
    await vi.advanceTimersByTimeAsync(119_999);
    expect(sampleWaiting.getSnapshot()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sampleWaiting.getSnapshot()).toBe(0);
  });

  it("stops a hanging call at once when the caller aborts, without trying again", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(hanging);
    const rejected = expect(listGames(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(500);
    controller.abort();
    await rejected;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a connection lost while reading the answer", async () => {
    const cutOff = new Response("{}", { status: 200 });
    Object.defineProperty(cutOff, "text", { value: () => Promise.reject(new TypeError("network error")) });
    fetchMock.mockResolvedValueOnce(cutOff).mockResolvedValueOnce(Response.json(inventedGameList));

    const result = listGames();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toEqual(inventedGameList);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries a connection lost while reading an error answer", async () => {
    const cutOff = new Response('{"detail": "Internal', { status: 500 });
    Object.defineProperty(cutOff, "text", { value: () => Promise.reject(new TypeError("network error")) });
    fetchMock.mockResolvedValueOnce(cutOff).mockResolvedValueOnce(Response.json(inventedGameList));

    const result = listGames();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toEqual(inventedGameList);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry an error answer it could read in full", async () => {
    fetchMock.mockResolvedValue(new Response("Internal Server Error", { status: 500 }));
    await expect(listGames()).rejects.toMatchObject({ message: "The sample game could not be loaded. Reload the page in a minute to try again.", status: 500, fromService: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry an answer that isn't JSON", async () => {
    fetchMock.mockResolvedValue(new Response("not json", { status: 200 }));
    await expect(listGames()).rejects.toMatchObject({
      message: "The match service returned an unreadable response.",
      status: 200,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("counts pending requests separately after three seconds and stops notifying unsubscribed listeners", async () => {
    let respondFirst!: (response: Response) => void;
    let respondSecond!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { respondFirst = resolve; }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => { respondSecond = resolve; }));
    const seen: number[] = [];
    const unsubscribe = sampleWaiting.subscribe(() => seen.push(sampleWaiting.getSnapshot()));

    const firstResult = listGames();
    await vi.advanceTimersByTimeAsync(1_000);
    const secondResult = listGames();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(sampleWaiting.getSnapshot()).toBe(0);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(sampleWaiting.getSnapshot()).toBe(2);
    respondFirst(Response.json(inventedGameList));
    await firstResult;
    expect(sampleWaiting.getSnapshot()).toBe(1);
    unsubscribe();
    respondSecond(Response.json(inventedGameList));
    await secondResult;
    expect(sampleWaiting.getSnapshot()).toBe(0);
    expect(seen).toEqual([1, 2, 1]);
  });
});

it("gives the same guidance after a network failure", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

  await expect(listGames()).rejects.toMatchObject({
    message: "Could not reach the local match service. Check that it is running.",
    status: null,
  });
});

// A reload would lose what isn't saved, and someone invited has no service of their own to check.
it.each(["", "1"])("asks to keep the page open when a shared game's work can't be saved (hosted: %j)", async (hosted) => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", hosted);
  const save = () => saveEvaluation({ gameId: "game-1", room: "room-1" }, {
    schema_version: 1, updated_at: "2027-01-02T10:00:00Z", status: "In progress", content: { title: "", blocks: [] },
  }, null);
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await expect(save()).rejects.toMatchObject({ message: "Could not reach Team Scouter. Keep this page open.", status: null });
  fetchMock.mockResolvedValueOnce(new Response("Internal Server Error", { status: 500 }));
  await expect(save()).rejects.toMatchObject({ message: "Could not reach Team Scouter. Keep this page open.", status: 500 });
  fetchMock.mockResolvedValueOnce(new Response("Internal Server Error", { status: 500 }));
  await expect(inviteMember("room-1", "assistant@example.test", "edit")).rejects.toMatchObject({
    message: "Could not reach Team Scouter. Try again in a minute.", status: 500,
  });
});

it("reports a malformed successful response as unreadable", async () => {
  fetchMock.mockResolvedValue(new Response("<html></html>"));

  await expect(listGames()).rejects.toMatchObject({
    message: "The match service returned an unreadable response.",
    status: 200,
  });
});

it.each([
  ["a team list whose team has a number for an ID", () => listLibraryTeams("local"),
    { teams: [{ id: 7, name: "Invented Blue", missing: {} }] }],
  ["a games list in place of a team overview", () => getTeamOverview("invented-blue", "local"), noTeamGames],
  ["a team's games in place of the Library", () => listLibraryGames(libraryQuery), noTeamGames],
  ["a Library game whose evaluation isn't one", () => listLibraryGames(libraryQuery), {
    ...emptyLibrary, games: [{ game: inventedGame, status: "Finished", missing: {} }], matching_games: 1, total_games: 1,
  }],
  ["a Library team without a games count", () => listLibraryGames(libraryQuery), {
    ...emptyLibrary, teams: [{ id: "invented-blue", name: "Invented Blue", missing: {} }],
  }],
  ["an overview whose player has text for a count", () => getTeamOverview("invented-blue", "local"), {
    ...emptyOverview, players: [{ id: "kite", name: "Kite", main_agent: null, agents: null, games_with_agent: "1",
      observed_games: 1, kd: null, missing: {} }],
  }],
  ["a team's games whose result isn't one", () => listTeamGames("invented-blue", { source: "local" }), {
    ...noTeamGames, games: [{ game: inventedGame, outcome: "victory", missing: {} }], matching_games: 1, total_games: 1,
  }],
  ["an overview whose recent game's date isn't a date", () => getTeamOverview("invented-blue", "local"), {
    ...emptyOverview, recent: { ...emptyOverview.recent, shown_games: 1, dated_games: 1, total_games: 1,
      games: [{ game_id: inventedGame.id, started_at: "unknown", opponent: null, outcome: null, missing: {} }] },
  }],
])("rejects %s as an unreadable response", async (_, load, body) => {
  fetchMock.mockResolvedValue(Response.json(body));

  await expect(load()).rejects.toMatchObject({
    name: "ApiError",
    message: "The match service returned an unreadable response.",
    status: 200,
  });
});

it("rejects a start reply naming a different game from the pick", async () => {
  // The selection and the reply refer to two different invented games.
  fetchMock.mockResolvedValue(Response.json({
    job_id: "practice-job", game_id: "invented:another", status: "checking", message: "Checking the game.",
  }, { status: 202 }));

  await expect(addLibraryGame({ path: "/practice/invented-games", game_id: inventedGame.id })).rejects.toMatchObject({
    name: "ApiError",
    message: "The match service returned an unreadable response.",
    status: 202,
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

it("reads and writes game work through the local API", async () => {
  const evaluation = {
    schema_version: 1,
    updated_at: "2026-01-01T12:00:00Z",
    content: { title: "Invented review", blocks: [{ id: "invented-block", kind: "heading" as const, text: "Invented" }] },
    status: "Done" as const,
  };
  const path = "/api/work/games/invented%3Apractice%23one/evaluation";
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(Response.json(evaluation));
  await expect(saveGameWork(inventedGame.id, "evaluation", evaluation)).resolves.toBeUndefined();
  await expect(getGameWork(inventedGame.id, "evaluation")).resolves.toEqual(evaluation);
  expect(fetchMock).toHaveBeenNthCalledWith(1, path, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(evaluation), signal: undefined,
  });
  expect(fetchMock).toHaveBeenNthCalledWith(2, path, { signal: undefined });
});

it("keeps hosted work in the current tab without using the work API or browser storage", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  vi.resetModules();
  const firstTab = await import("./client");
  const team = { team_id: "invented-practice-team" };
  const work = { schema_version: 1, updated_at: "2026-01-01T12:00:00Z" };
  const evaluation = { ...work, content: { title: "Invented review", blocks: [] }, status: "Done" as const };
  const drawings = { ...work, content: ["Invented drawing"] };
  const questions = { ...work, content: ["What happened in the invented round?"] };
  const browserStorage = vi.spyOn(Storage.prototype, "setItem");
  await expect(firstTab.getMyTeam()).rejects.toMatchObject({ status: 404 });
  await expect(firstTab.saveMyTeam(team)).resolves.toBeUndefined();
  await firstTab.saveGameWork(inventedGame.id, "evaluation", evaluation);
  await firstTab.saveGameWork(inventedGame.id, "drawings", drawings);
  await firstTab.saveGameWork(inventedGame.id, "questions", questions);

  vi.resetModules();
  const newTab = await import("./client");
  await expect(newTab.getMyTeam()).rejects.toMatchObject({ status: 404 });
  await expect(newTab.listEvaluationStatuses()).resolves.toEqual({});
  for (const kind of ["evaluation", "drawings", "questions"] as const) {
    await expect(newTab.getGameWork(inventedGame.id, kind)).rejects.toMatchObject({ status: 404, fromService: true });
  }
  await expect(newTab.getDrawings(newTab.ownCopy(inventedGame.id))).rejects.toMatchObject({ status: 404, fromService: true });
  await newTab.saveMyTeam({ team_id: "another-invented-team" });
  await newTab.saveGameWork(inventedGame.id, "evaluation", { ...evaluation, status: "In progress" });
  await expect(firstTab.getMyTeam()).resolves.toEqual(team);
  await expect(firstTab.listEvaluationStatuses()).resolves.toEqual({ [inventedGame.id]: "Done" });
  await expect(firstTab.getGameWork(inventedGame.id, "evaluation")).resolves.toEqual(evaluation);
  await expect(firstTab.getGameWork(inventedGame.id, "drawings")).resolves.toEqual(drawings);
  await expect(firstTab.getGameWork(inventedGame.id, "questions")).resolves.toEqual(questions);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(browserStorage).not.toHaveBeenCalled();
});
