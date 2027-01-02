import type { components, operations } from "./schema";
import { apiDate } from "./time";

type ResponseBody<Response> = Response extends { content: { "application/json": infer Body } } ? Body : void;

type SuccessBody<Responses> = {
  [Status in keyof Responses]: `${Status & (number | string)}` extends `2${string}`
    ? ResponseBody<Responses[Status]>
    : never;
}[keyof Responses];

type MyTeam = components["schemas"]["MyTeam"];
type WorkReads = {
  evaluation: "getEvaluation";
  drawings: "getDrawings";
  questions: "getQuestions";
};
type WorkKind = keyof WorkReads;
type WorkDocument<Kind extends WorkKind> = SuccessBody<operations[WorkReads[Kind]]["responses"]>;
type EvaluationStatuses = SuccessBody<operations["listEvaluationStatuses"]["responses"]>;

// The latest save of the team choice, so a page opened before it has finished can wait for it.
let teamSave: Promise<void> | undefined;

// A fresh document gets fresh memory, including on reload or in a duplicated tab.
let tabTeam: MyTeam | undefined;
const tabDocuments: { [Kind in WorkKind]: Map<string, WorkDocument<Kind>> } = {
  evaluation: new Map(),
  drawings: new Map(),
  questions: new Map(),
};

const serviceUnavailable = "Could not reach the local match service. Check that it is running.";
const sampleUnavailable = "The sample game could not be loaded. Reload the page in a minute to try again.";
const unreadableResponse = "The match service returned an unreadable response.";
const sampleRetryBudget = 120_000;
const sampleNoticeDelay = 3_000;
const sampleRetryStatuses = new Set([502, 503, 504]);
const askLost = "The connection was lost before little homie answered. Try again in a minute.";
// Each names what was being done, as someone signing out isn't signing in.
const accountUnavailable: Record<string, string> = {
  "/auth/sign-out": "Could not sign out. Try again in a minute.",
  "/auth/create-account": "Could not create the account. Try again in a minute.",
  "/auth/forgot-password": "Could not send the reset link. Try again in a minute.",
};
const isAsk = (path: string) => path.endsWith("/ask");
const roomCall = /^\/rooms\/([^/?]+)\/([^/?]+)/;
/**
 * What the page says when the service can't be reached. A reload would lose a judge's questions, or work in a shared
 * game that isn't saved yet, so they aren't told to. Someone invited has no service of their own to check either.
 */
function unavailableFor(path: string, hosted: boolean) {
  const shared = roomCall.exec(path)?.[2];
  if (shared === "evaluation" || shared === "drawings") return "Could not reach Team Scouter. Keep this page open.";
  if (path.startsWith("/rooms") || path.startsWith("/invites")) return "Could not reach Team Scouter. Try again in a minute.";
  if (!hosted) return serviceUnavailable;
  return isAsk(path) ? "Little homie can't be reached right now. Try again in a minute."
    : path.startsWith("/auth/") ? accountUnavailable[path] ?? "Could not sign in. Try again in a minute." : sampleUnavailable;
}

let waitingRequests = 0;
const waitingListeners = new Set<() => void>();

export const sampleWaiting = {
  subscribe(listener: () => void) {
    waitingListeners.add(listener);
    return () => { waitingListeners.delete(listener); };
  },
  getSnapshot: () => waitingRequests,
};

function changeWaitingRequests(change: number) {
  waitingRequests += change;
  for (const listener of waitingListeners) listener();
}

export const signedOutEvent = "scouter:signed-out";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    // True only for the service's own error answers: JSON with a detail, sent instead of doing the request.
    // A plain answer from something in between, such as the development server's proxy after losing the
    // connection, or from the service's server after an unexpected failure, does not show what was done.
    readonly fromService = false,
    // What was sent is more than the service keeps: it would be refused again until something is taken out.
    readonly tooBig = false,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const nothingSaved = "No saved work here yet.";

// Only the service's own answer that nothing is saved shows there is no saved work. Another 404, such as the
// service's answer for a path it doesn't know or a plain one from something in between, does not.
export function isNothingSaved(error: unknown) {
  return error instanceof ApiError && error.status === 404 && error.fromService && error.message === nothingSaved;
}

const unreadableWork = "The saved work could not be read.";

// The service's own answer when saved work is there but can't be read, such as a file that isn't valid JSON.
export function isUnreadableWork(error: unknown) {
  return error instanceof ApiError && error.status === 503 && error.fromService && error.message === unreadableWork;
}

function request<Operation extends keyof operations>(
  path: string,
  options: RequestInit,
): Promise<SuccessBody<operations[Operation]["responses"]>>;
function request(path: string, options: RequestInit): Promise<unknown> {
  return inRoom(path, options, () => requestOnce(path, options));
}

async function requestOnce(path: string, options: RequestInit): Promise<unknown> {
  if (!isHosted()) {
    const response = await requestResponse(path, options);
    return response.status === 204 ? undefined : readJson(response, options.signal);
  }

  let waiting = false;
  // An answer takes little homie longer than this. Ask says so itself, and the sign-in in it does too.
  const noticeTimer = isAsk(path) || path.startsWith("/auth/") ? undefined : setTimeout(() => {
    waiting = true;
    changeWaitingRequests(1);
  }, sampleNoticeDelay);

  try {
    return await retryHosted(path, options);
  } finally {
    clearTimeout(noticeTimer);
    if (waiting) changeWaitingRequests(-1);
  }
}

// The local service's answer, asked for once. The hosted site's calls are tried again in retryHosted instead, and it
// keeps the coach's own work in the tab, so it never reads that work through here.
function requestResponse(path: string, options: RequestInit) {
  return inRoom(path, options, () => fetchResponse(path, options, isHosted()));
}

/**
 * The hosted sample's service sleeps after a quiet spell. A first call can then hang while it wakes, or get a plain
 * 502 from Render. Calls are tried again until the service answers, for at most two minutes in all.
 */
async function retryHosted(path: string, options: RequestInit): Promise<unknown> {
  const { signal } = options;
  // A lost connection or a late answer can mean the question was asked, and a judge has only so many a day. So it is
  // sent again only while the service isn't up.
  const asks = isAsk(path);
  const deadline = Date.now() + sampleRetryBudget;
  let delay = 1_000;
  while (true) {
    signal?.throwIfAborted();
    const attempt = new AbortController();
    const stop = () => attempt.abort(signal?.reason);
    signal?.addEventListener("abort", stop, { once: true });
    // A call still hanging at the two minutes is stopped, so the visitor is told to reload.
    let overdue = false;
    const cutoff = setTimeout(() => {
      overdue = true;
      attempt.abort();
    }, Math.max(deadline - Date.now(), 0));
    try {
      const response = await fetchResponse(path, { ...options, signal: attempt.signal }, true);
      return response.status === 204 ? undefined : await readSampleJson(response, attempt.signal, unavailableFor(path, true));
    } catch (error) {
      signal?.throwIfAborted();
      if (asks && (overdue || (error instanceof ApiError && (error.status === null || error.status === 504)
        && !error.fromService))) throw new ApiError(askLost);
      if (overdue) throw new ApiError(unavailableFor(path, true));
      if (!(error instanceof ApiError) || error.fromService
        || (error.status !== null && !sampleRetryStatuses.has(error.status))) {
        throw error;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw error;
      await waitForRetry(Math.min(delay, remaining), signal);
      if (Date.now() >= deadline) throw error;
      delay = Math.min(delay * 2, 5_000);
    } finally {
      clearTimeout(cutoff);
      signal?.removeEventListener("abort", stop);
    }
  }
}

/** The answer's JSON. A connection lost while reading it is tried again, like one lost before the answer came. */
async function readSampleJson(response: Response, signal: AbortSignal, unavailable: string) {
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ApiError(unavailable);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError(unreadableResponse, response.status);
  }
}

async function waitForRetry(delay: number, signal?: AbortSignal | null) {
  signal?.throwIfAborted();
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, delay);
    signal?.addEventListener("abort", finish, { once: true });
  });
  signal?.throwIfAborted();
}

async function fetchResponse(path: string, options: RequestInit, hosted: boolean) {
  const { signal } = options;
  const unavailable = unavailableFor(path, hosted);
  let response: Response;
  try {
    response = await fetch(`/api${path}`, options);
  } catch {
    signal?.throwIfAborted();
    throw new ApiError(unavailable);
  }

  if (!hosted && response.status === 502) {
    throw new ApiError(unavailable, response.status);
  }
  if (!response.ok) {
    signal?.throwIfAborted();
    if (response.status === 401 && path !== "/auth/sign-out") window.dispatchEvent(new Event(signedOutEvent));
    const error = await readError(response, signal, hosted ? unavailable : null);
    signal?.throwIfAborted();
    const detail = error?.detail;
    let message = unavailable === serviceUnavailable
      ? "The local match service could not answer. Check that it is running, then try again." : unavailable;
    if (typeof detail === "string" && detail.trim()) {
      message = detail;
    } else if (response.status === 422 && Array.isArray(detail)) {
      message = detail.some((issue) => issue?.loc?.[0] === "body" && issue.loc[1] === "path")
        ? "Enter the full path to a game file or folder."
        : "Some information was missing or invalid. Check the details and try again.";
    }
    const fromService = typeof error === "object" && error !== null && "detail" in error;
    const tooBig = fromService && (response.status === 413
      || (Array.isArray(detail) && detail.some((issue) => issue?.type === "too_many_values")));
    throw new ApiError(message, response.status, fromService, tooBig);
  }

  return response;
}

/**
 * An error answer's JSON, or null when it isn't JSON. On the hosted site a connection lost while it is read is tried
 * again like one lost before any answer came, as the service may still be waking.
 */
async function readError(response: Response, signal: AbortSignal | null | undefined, lost: string | null) {
  let text: string;
  try {
    text = await response.text();
  } catch {
    signal?.throwIfAborted();
    if (lost) throw new ApiError(lost);
    return null;
  }
  try {
    return JSON.parse(text) as { detail?: unknown } | null;
  } catch {
    return null;
  }
}

async function readJson(response: Response, signal?: AbortSignal | null) {
  try {
    return await response.json();
  } catch {
    signal?.throwIfAborted();
    throw new ApiError(unreadableResponse, response.status);
  }
}

export function isUnreadableResponse(error: Error | null): error is ApiError {
  return error instanceof ApiError && !error.fromService && error.message === unreadableResponse;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonemptyText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function nullableText(value: unknown) {
  return value === null || typeof value === "string";
}

function optionalText(value: unknown) {
  return value === undefined || nullableText(value);
}

function optionalRetry(value: unknown) {
  return value === undefined || typeof value === "boolean";
}

// Only check the game fields the card uses. Other metadata and round contents belong to Review.
function isGameCard(game: unknown) {
  return isRecord(game) && nonemptyText(game.id)
    && nullableText(game.map) && nullableText(game.event) && nullableText(game.stage) && nullableText(game.started_at)
    && Array.isArray(game.teams) && game.teams.every((team: unknown) => isRecord(team)
      && typeof team.id === "string" && nullableText(team.name)
      && (team.rounds_won === null || (typeof team.rounds_won === "number" && Number.isFinite(team.rounds_won))));
}

function isMissingMap(value: unknown) {
  return isRecord(value) && Object.values(value).every((reason) => typeof reason === "string");
}

function nullableDateTime(value: unknown) {
  return value === null || (typeof value === "string" && Number.isFinite(Date.parse(value)));
}

function nullableInteger(value: unknown) {
  return value === null || Number.isInteger(value);
}

function isGame(game: unknown) {
  return isRecord(game) && isGameCard(game) && typeof game.added === "boolean" && nullableDateTime(game.started_at)
    && (game.source === "local" || game.source === "invented") && game.score_scope === "all rounds in this game"
    && isMissingMap(game.missing) && Array.isArray(game.teams) && game.teams.every((team: unknown) =>
      isRecord(team) && nullableInteger(team.rounds_won) && isMissingMap(team.missing));
}

function isRoundTeam(team: unknown) {
  return isRecord(team) && typeof team.team_id === "string" && nullableText(team.side)
    && nullableInteger(team.credits) && nullableInteger(team.loadout_value) && isMissingMap(team.missing);
}

function isTeamScore(score: unknown) {
  return isRecord(score) && typeof score.team_id === "string" && Number.isInteger(score.rounds_won);
}

const clockShows = new Set<unknown>(["buy_phase", "round", "spike", "spike_defused", "spike_detonated", "round_over"]);
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);

function isClockStretch(stretch: unknown) {
  return isRecord(stretch) && clockShows.has(stretch.shows) && finite(stretch.starts)
    && (stretch.zero_at === null || finite(stretch.zero_at)) && nullableText(stretch.unknown);
}

// A service from before the clock sends none: the time left is then unknown. One from before the barrier drop was
// sent leaves it out, so the drop has no mark.
function isRoundClock(clock: unknown) {
  return clock === undefined || clock === null || (isRecord(clock) && finite(clock.round_seconds)
    && finite(clock.spike_seconds) && (clock.barriers_drop === undefined || clock.barriers_drop === null
      || finite(clock.barriers_drop))
    && Array.isArray(clock.stretches) && clock.stretches.every(isClockStretch));
}

function isRound(round: unknown) {
  return isRecord(round) && Number.isInteger(round.number) && nullableDateTime(round.started_at)
    && nullableDateTime(round.ended_at) && nullableText(round.winner_team_id) && nullableText(round.end_reason)
    && Array.isArray(round.teams) && round.teams.every(isRoundTeam) && isMissingMap(round.missing)
    && (round.score_after === null || (Array.isArray(round.score_after) && round.score_after.every(isTeamScore)))
    && isRoundClock(round.clock);
}

function isLibraryAvailability(value: Record<string, unknown>) {
  return typeof value.already_in_library === "boolean"
    && optionalText(value.library_copy_problem) && optionalText(value.library_records_missing);
}

function isUnreadableGame(game: unknown) {
  return isRecord(game) && (game.id === null || nonemptyText(game.id)) && nonemptyText(game.reason);
}

export async function listGames(signal?: AbortSignal) {
  const listing = await request<"listGames">("/games", { signal });
  if (!isRecord(listing) || !Array.isArray(listing.games) || !listing.games.every(isGameCard)
    || !Array.isArray(listing.unreadable) || !listing.unreadable.every(isUnreadableGame)) {
    throw new ApiError(unreadableResponse, 200);
  }
  return listing;
}

type LibraryQueryBody = operations["listLibraryGames"]["requestBody"]["content"]["application/json"];
export type LibraryQuery = Omit<LibraryQueryBody, "statuses">;

const evaluationStatuses = new Set<unknown>(["Not started", "In progress", "Done"]);

function isLibraryGames(list: unknown) {
  return isRecord(list) && Array.isArray(list.games) && list.games.every((item: unknown) =>
    isRecord(item) && isGameCard(item.game) && (item.status === null || evaluationStatuses.has(item.status))
      && isMissingMap(item.missing) && (item.room === undefined || item.room === null || nonemptyText(item.room)))
    && Array.isArray(list.teams) && list.teams.every((team: unknown) => isLibraryTeam(team) && isCount(team.games))
    && Array.isArray(list.maps) && list.maps.every((name: unknown) => typeof name === "string")
    && Array.isArray(list.unreadable) && list.unreadable.every(isUnreadableGame)
    && isCount(list.matching_games) && isCount(list.total_games)
    && isCount(list.unreadable_games);
}

export async function listLibraryGames(query: LibraryQuery, signal?: AbortSignal, shared?: EvaluationStatuses) {
  // The cards show each game's status, so the listing waits for an evaluation save still on its way.
  await evaluationSavesSettled();
  signal?.throwIfAborted();
  const statuses = isHosted() ? tabEvaluationStatuses() : undefined;
  // The service uses these for both the card and the evaluation filter, before paging.
  if (statuses && shared) {
    for (const [game, status] of Object.entries(shared)) {
      if (status !== null) statuses[game] = status;
    }
  }
  const list = await request<"listLibraryGames">("/library/games", postJson({ ...query, statuses } satisfies LibraryQueryBody, signal));
  if (!isLibraryGames(list)) throw new ApiError(unreadableResponse, 200);
  for (const entry of list.games) {
    if (shared?.[entry.game.id] === null) entry.status = null;
  }
  return list;
}

type TeamSource = operations["listLibraryTeams"]["parameters"]["query"]["source"];
// The team comes as its own argument.
export type TeamGameQuery = Omit<operations["listTeamGames"]["parameters"]["query"], "team_id">;

function isCount(value: unknown) {
  return Number.isInteger(value) && (value as number) >= 0;
}

function nullableCount(value: unknown) {
  return value === null || isCount(value);
}

const outcomes = new Set<unknown>(["win", "loss"]);

function nullableOutcome(value: unknown) {
  return value === null || outcomes.has(value);
}

function isLibraryTeam(team: unknown): team is Record<string, unknown> {
  return isRecord(team) && typeof team.id === "string" && nullableText(team.name) && isMissingMap(team.missing);
}

// My team checks every field its pages read, as the Library checks what its game cards read.
function isTeamGames(list: unknown) {
  return isRecord(list) && Array.isArray(list.games) && list.games.every((item: unknown) =>
    isRecord(item) && isGameCard(item.game) && nullableOutcome(item.outcome) && isMissingMap(item.missing))
    && isCount(list.matching_games) && isCount(list.total_games);
}

function isPlayerRatio(kd: unknown) {
  return isRecord(kd) && (kd.ratio === null || (typeof kd.ratio === "number" && Number.isFinite(kd.ratio)))
    && isCount(kd.kills) && isCount(kd.deaths) && isCount(kd.games) && isMissingMap(kd.missing);
}

function isTeamPlayer(player: unknown) {
  return isRecord(player) && typeof player.id === "string" && nullableText(player.name)
    && nullableText(player.main_agent) && (player.agents === null || (Array.isArray(player.agents)
      && player.agents.every((item: unknown) => isRecord(item) && typeof item.agent === "string" && isCount(item.games))))
    && isCount(player.games_with_agent) && isCount(player.observed_games)
    && (player.kd === null || isPlayerRatio(player.kd)) && isMissingMap(player.missing);
}

// The recent results show each game's date, so it must read as a date the way the page reads it.
function isDateTime(value: unknown) {
  return typeof value === "string" && Number.isFinite(apiDate(value).getTime());
}

function isRecentGame(game: unknown) {
  return isRecord(game) && nonemptyText(game.game_id) && isDateTime(game.started_at)
    && (game.opponent === null || isLibraryTeam(game.opponent)) && nullableOutcome(game.outcome)
    && isMissingMap(game.missing);
}

function isTeamOverview(overview: unknown) {
  if (!isRecord(overview)) return false;
  const { record, recent, players, opponents, maps } = overview;
  return isLibraryTeam(overview.team)
    && isRecord(record) && nullableCount(record.wins) && nullableCount(record.losses)
    && isCount(record.scored_games) && isMissingMap(record.missing)
    && isRecord(recent) && (recent.games === null || (Array.isArray(recent.games) && recent.games.every(isRecentGame)))
    && isCount(recent.shown_games) && isCount(recent.dated_games) && isCount(recent.undated_games)
    && isCount(recent.total_games) && isMissingMap(recent.missing)
    && (players === null || (Array.isArray(players) && players.every(isTeamPlayer)))
    && isCount(overview.games_with_players) && isCount(overview.games_checked) && isCount(overview.games_unreadable)
    && Array.isArray(opponents) && opponents.every((team: unknown) => isLibraryTeam(team) && isCount(team.games))
    && Array.isArray(maps) && maps.every((name: unknown) => typeof name === "string")
    && isTeamGames(overview.game_list) && isMissingMap(overview.missing);
}

export async function listLibraryTeams(source: TeamSource, signal?: AbortSignal) {
  const directory = await request<"listLibraryTeams">(`/teams?${new URLSearchParams({ source })}`, { signal });
  if (!isRecord(directory) || !Array.isArray(directory.teams) || !directory.teams.every(isLibraryTeam)) {
    throw new ApiError(unreadableResponse, 200);
  }
  return directory;
}

export async function getTeamLineups(teamId: string, source: TeamSource, mapName: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ team_id: teamId, source, map_name: mapName });
  const lineups = await request<"getTeamLineups">(`/teams/lineups?${params}`, { signal });
  if (!isRecord(lineups) || Object.values(lineups).some(names =>
    !Array.isArray(names) || names.length !== 5 || !names.every(nonemptyText))) {
    throw new ApiError(unreadableResponse, 200);
  }
  return lineups;
}

export const TEAM_PAGE_SIZE = 12;
// The Library's cards come a page at a time too: 24 fills whole rows of two, three or four cards.
export const LIBRARY_PAGE_SIZE = 24;

export async function getTeamOverview(teamId: string, source: TeamSource, signal?: AbortSignal,
  options: Pick<operations["getTeamOverview"]["parameters"]["query"], "limit" | "include_players"> = {}) {
  // A team ID can hold any text, so it goes in the query, where a slash or ".." stays part of it.
  const query = new URLSearchParams({ team_id: teamId, source });
  if (options.limit != null) query.set("limit", String(options.limit));
  if (options.include_players === false) query.set("include_players", "false");
  const overview = await request<"getTeamOverview">(`/teams/overview?${query}`, { signal });
  if (!isTeamOverview(overview)) throw new ApiError(unreadableResponse, 200);
  return overview;
}

export async function listTeamGames(teamId: string, query: TeamGameQuery, signal?: AbortSignal) {
  const parameters = new URLSearchParams({ team_id: teamId, source: query.source });
  if (query.opponent) parameters.set("opponent", query.opponent);
  if (query.opponent_name) parameters.set("opponent_name", query.opponent_name);
  if (query.map_name) parameters.set("map_name", query.map_name);
  if (query.result) parameters.set("result", query.result);
  if (query.order) parameters.set("order", query.order);
  if (query.limit != null) parameters.set("limit", String(query.limit));
  if (query.offset) parameters.set("offset", String(query.offset));
  const games = await request<"listTeamGames">(`/teams/games?${parameters}`, { signal });
  if (!isTeamGames(games)) throw new ApiError(unreadableResponse, 200);
  return games;
}

type GamePick = operations["checkLibraryGame"]["requestBody"]["content"]["application/json"];
type ImportJob = components["schemas"]["ImportJob"];
const importStatuses = new Set<ImportJob["status"]>(["checking", "copying", "done", "failed"]);

// A reply the page can follow names the job and one of its four statuses, and has a message, which a
// failed job must fill with the reason to show the coach.
function requireImportJob(job: ImportJob, status: number, gameId?: string | null): ImportJob {
  if (!nonemptyText(job?.job_id) || !importStatuses.has(job.status) || typeof job.message !== "string"
    || !optionalRetry(job.can_retry) || (job.status === "failed" && !nonemptyText(job.message))
    || (job.game_id != null && (!nonemptyText(job.game_id) || (gameId != null && job.game_id !== gameId)))) {
    throw new ApiError(unreadableResponse, status);
  }
  return job;
}

export async function checkLibraryGame(pick: GamePick, signal?: AbortSignal) {
  const result = await request<"checkLibraryGame">("/library/check", postJson(pick, signal));
  if (!isRecord(result) || !isLibraryAvailability(result) || typeof result.readable !== "boolean"
    || typeof result.message !== "string" || !optionalRetry(result.can_retry)
    || (result.game_id != null && !nonemptyText(result.game_id))
    || (result.game != null && !isGameCard(result.game))
    || (result.choices != null && (!Array.isArray(result.choices)
      || !result.choices.every((choice: unknown) =>
        isRecord(choice) && isLibraryAvailability(choice) && isGameCard(choice.game))))) {
    throw new ApiError(unreadableResponse, 200);
  }
  const reported = result.game_id ?? null;
  const cardId = result.game?.id ?? null;
  // Without choices, a reply about one game needs that game's card, or the page has nothing to show.
  const aboutOneGame = !result.choices?.length && (reported !== null || result.readable || result.already_in_library);
  if ((aboutOneGame && cardId === null) || (reported !== null && cardId !== null && cardId !== reported)) {
    throw new ApiError(unreadableResponse, 200);
  }
  // A check by ID can return no match, but it can't identify another game or ask the coach to choose again.
  const picked = pick.game_id;
  if (picked != null && ((reported != null && reported !== picked) || (cardId != null && cardId !== picked)
    || ((result.readable || result.already_in_library) && reported !== picked) || result.choices?.length)) {
    throw new ApiError(unreadableResponse, 200);
  }
  return result;
}

export async function addLibraryGame(pick: GamePick, signal?: AbortSignal) {
  return requireImportJob(await request<"addLibraryGame">("/library/imports", postJson(pick, signal)), 202, pick.game_id);
}

export async function getLibraryImport(jobId: string, gameId: string, signal?: AbortSignal) {
  const job = requireImportJob(await request<"getLibraryImport">(`/library/imports/${encodeURIComponent(jobId)}`, { signal }), 200, gameId);
  if (job.job_id !== jobId) throw new ApiError(unreadableResponse, 200);
  return job;
}

// Add a game and Review use the same validation for complete game details.
export async function getGame(gameId: operations["getGame"]["parameters"]["path"]["game_id"], signal?: AbortSignal) {
  const detail = await request<"getGame">(`/games/${encodeURIComponent(gameId)}`, { signal });
  if (!isRecord(detail) || !isGame(detail.game) || detail.game.id !== gameId || !isMissingMap(detail.missing)
    || (detail.rounds !== null && (!Array.isArray(detail.rounds) || !detail.rounds.every(isRound)))) {
    throw new ApiError(unreadableResponse, 200);
  }
  return detail;
}

const objectList = (value: unknown): value is Record<string, unknown>[] => Array.isArray(value) && value.every(isRecord);
const nullableObjects = (value: unknown) => value === null || objectList(value);
const textList = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === "string");
const gameScope = (value: unknown) => isRecord(value) && objectList(value.games);

export async function getRound(
  gameId: operations["getRoundTimeline"]["parameters"]["path"]["game_id"],
  roundNumber: operations["getRoundTimeline"]["parameters"]["path"]["round_number"],
  signal?: AbortSignal,
) {
  const timeline = await request<"getRoundTimeline">(`/games/${encodeURIComponent(gameId)}/rounds/${roundNumber}`, { signal });
  if (!isRecord(timeline) || timeline.game_id !== gameId || timeline.round_number !== roundNumber
    || !nullableObjects(timeline.players) || !nullableObjects(timeline.events) || !isMissingMap(timeline.missing)
    || (timeline.roster !== undefined && !objectList(timeline.roster))
    || (timeline.still !== undefined && !objectList(timeline.still))
    || (timeline.abilities !== undefined && !isRecord(timeline.abilities))
    || (timeline.alive !== undefined && !objectList(timeline.alive))
    || (timeline.star_uses !== undefined && !objectList(timeline.star_uses))) {
    throw new ApiError(unreadableResponse, 200);
  }
  return timeline;
}

function isBuy(buy: unknown) {
  return isRecord(buy) && typeof buy.team_id === "string" && Number.isInteger(buy.round_number)
    && nullableText(buy.side) && nullableText(buy.kind)
    && nullableInteger(buy.credits) && nullableInteger(buy.loadout_value)
    && isMissingMap(buy.missing) && (buy.players === null || (objectList(buy.players) && buy.players.every(player =>
      typeof player.player_id === "string" && isMissingMap(player.missing)
      && (player.guns === null || textList(player.guns)) && nullableObjects(player.abilities))));
}

export async function getEconomy(
  gameId: operations["getEconomy"]["parameters"]["path"]["game_id"],
  signal?: AbortSignal,
) {
  const economy = await request<"getEconomy">(`/games/${encodeURIComponent(gameId)}/stats/economy`, { signal });
  if (!isRecord(economy) || economy.game_id !== gameId || !isMissingMap(economy.missing)
    || !textList(economy.team_ids) || !textList(economy.kinds) || typeof economy.counted_over !== "string"
    || !isRecord(economy.rule) || typeof economy.rule.summary !== "string"
    || !finite(economy.rule.full_buy_from) || !finite(economy.rule.half_buy_from)
    || !Array.isArray(economy.rule.pistol_rounds) || !economy.rule.pistol_rounds.every(Number.isInteger)
    || (economy.buys !== null && (!Array.isArray(economy.buys) || !economy.buys.every(isBuy)))) {
    throw new ApiError(unreadableResponse, 200);
  }
  return economy;
}

export async function getGameDuels(
  gameId: operations["getGameDuels"]["parameters"]["path"]["game_id"],
  signal?: AbortSignal,
) {
  const duels = await request<"getGameDuels">(`/games/${encodeURIComponent(gameId)}/stats/duels`, { signal });
  if (!isRecord(duels) || !gameScope(duels.counted_over)
    || !objectList(duels.excluded_kills) || !objectList(duels.excluded_rounds)
    || !objectList(duels.rosters) || !duels.rosters.every(roster => objectList(roster.players))
    || !objectList(duels.pairs) || !duels.pairs.every(pair => textList(pair.player_ids)
      && objectList(pair.fights) && gameScope(pair.counted_over) && isMissingMap(pair.missing))) {
    throw new ApiError(unreadableResponse, 200);
  }
  return duels;
}

/** The Heatmap's filters, as the service names them. Each one is left out of the request when it is not set. */
export interface HeatFilters {
  side?: operations["getHeatmap"]["parameters"]["query"]["side"];
  part?: operations["getHeatmap"]["parameters"]["query"]["part"];
  rounds?: number[];
}

function heatQuery(filters: HeatFilters, gameIds: string[] = []) {
  const query = new URLSearchParams();
  for (const gameId of gameIds) query.append("game_id", gameId);
  if (filters.side) query.set("side", filters.side);
  if (filters.part) query.set("part", filters.part);
  for (const round of filters.rounds ?? []) query.append("round", String(round));
  const text = query.toString();
  return text ? `?${text}` : "";
}

function heatLayers(row: Record<string, unknown>) {
  return ["positions", "kills", "deaths"].every(kind => {
    const layer = row[kind];
    return layer === null || (isRecord(layer) && objectList(layer.cells) && gameScope(layer.counted_over));
  });
}

function checkedHeatmap(heat: components["schemas"]["HeatStats"]) {
  if (!isRecord(heat) || !textList(heat.game_ids) || typeof heat.map !== "string"
    || !isRecord(heat.grid) || !isRecord(heat.rule) || !isRecord(heat.filters)
    || !gameScope(heat.counted_over) || !objectList(heat.excluded_rounds) || !objectList(heat.unassigned_by_kind)
    || !objectList(heat.teams) || !heat.teams.every(team => heatLayers(team)
      && objectList(team.players) && team.players.every(heatLayers))
    || (heat.death_details !== undefined && !objectList(heat.death_details))) {
    throw new ApiError(unreadableResponse, 200);
  }
  return heat;
}

/** Where players were in one game. Every layer, team and player comes back at once, so those switch without asking again. */
export async function getGameHeatmap(
  gameId: operations["getGameHeatmap"]["parameters"]["path"]["game_id"],
  filters: HeatFilters,
  signal?: AbortSignal,
) {
  return checkedHeatmap(await request<"getGameHeatmap">(
    `/games/${encodeURIComponent(gameId)}/stats/heatmap${heatQuery(filters)}`, { signal }));
}

/** The same across several games. The service answers 422 when they are not all on one map. */
export async function getHeatmap(gameIds: string[], filters: HeatFilters, signal?: AbortSignal) {
  return checkedHeatmap(await request<"getHeatmap">(`/stats/heatmap${heatQuery(filters, gameIds)}`, { signal }));
}

type UtilityQuery = NonNullable<operations["getGameUtility"]["parameters"]["query"]>;

/** Where and when each ability was used in one game, counted by the service over the side and part asked for. */
export async function getGameUtility(
  gameId: operations["getGameUtility"]["parameters"]["path"]["game_id"],
  filters: Pick<UtilityQuery, "side" | "part">,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  if (filters.side) query.set("side", filters.side);
  if (filters.part) query.set("part", filters.part);
  const search = query.size ? `?${query}` : "";
  const utility = await request<"getGameUtility">(`/games/${encodeURIComponent(gameId)}/stats/utility${search}`, { signal });
  if (!isRecord(utility) || !gameScope(utility.counted_over) || !isRecord(utility.filters)
    || !isRecord(utility.rule) || !isRecord(utility.place_rule) || !objectList(utility.players)
    || !objectList(utility.excluded_rounds) || !objectList(utility.excluded_use_rounds) || !objectList(utility.excluded_uses)
    || !objectList(utility.abilities) || !utility.abilities.every(row => objectList(row.uses) && objectList(row.sides)
      && isRecord(row.overall) && objectList(row.overall.places) && objectList(row.overall.parts)
      && objectList(row.overall.rounds_played) && objectList(row.overall.rounds_used)
      && objectList(row.overall.rounds_unknown))) {
    throw new ApiError(unreadableResponse, 200);
  }
  return utility;
}

export type Answer = SuccessBody<operations["askLittleHomie"]["responses"]>;
export type AskRequest = operations["askLittleHomie"]["requestBody"]["content"]["application/json"];

// The sign-in still on its way, if there is one. A question waits for it, so it isn't asked before the judge is signed in.
let signingIn: Promise<unknown> = Promise.resolve();

/** Little homie's checked answer about the open game. The service on this machine answers one question at a time. */
export async function askLittleHomie(
  gameId: operations["askLittleHomie"]["parameters"]["path"]["game_id"],
  question: AskRequest,
  signal?: AbortSignal,
) {
  await new Promise<void>((resolve, reject) => {
    void signingIn.then(() => resolve());
    signal?.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
  });
  return request<"askLittleHomie">(`/games/${encodeURIComponent(gameId)}/ask`, postJson(question, signal));
}

/** The hosted sample site: invented games only. Anyone can sign in there to share a game; only judges ask little homie. */
export function isHosted() {
  return import.meta.env.VITE_SCOUTER_HOSTED === "1";
}

/**
 * The hosted sample site saves no coach work on disk. Work is kept in this tab's memory and a reload clears it, unless
 * the game is shared: then it is in the shared game's memory on the service (D-068).
 */
export function keepsWorkInTab() {
  return isHosted();
}

// Evaluation saves still on their way. The game cards wait for them, so a card shows the status the coach just set.
const evaluationSaves = new Set<Promise<unknown>>();

/** Counts an evaluation save, including the saves queued behind it, until it settles. */
export function trackEvaluationSave(save: Promise<unknown>) {
  evaluationSaves.add(save);
  void save.catch(() => {}).finally(() => evaluationSaves.delete(save));
}

/** Waits until no evaluation save is on its way, so a read finds the coach's latest save. */
export async function evaluationSavesSettled() {
  while (evaluationSaves.size) await Promise.allSettled(evaluationSaves);
}

function readTabWork<T>(document: T | undefined, signal?: AbortSignal): T {
  signal?.throwIfAborted();
  // The tab's own store stands in for the service, so its answer counts as the service's.
  if (document === undefined) throw new ApiError(nothingSaved, 404, true);
  return structuredClone(document);
}

function jsonPut(document: unknown, signal?: AbortSignal): RequestInit {
  return {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(document),
    signal,
  };
}

export async function getMyTeam(signal?: AbortSignal) {
  if (isHosted()) return readTabWork(tabTeam, signal);
  // A page opened while a new choice is still being saved shows that choice, or the old one if the save fails.
  await teamSave?.catch(() => undefined);
  const team = await request<"getMyTeam">("/work/my-team", { signal });
  if (!nonemptyText(team?.team_id)) throw new ApiError(unreadableResponse, 200);
  return team;
}

function tabEvaluationStatuses(): Record<string, components["schemas"]["EvaluationStatus"]> {
  return Object.fromEntries(Array.from(tabDocuments.evaluation, ([gameId, { status }]) => [gameId, status]));
}

export async function listEvaluationStatuses(signal?: AbortSignal): Promise<EvaluationStatuses> {
  await evaluationSavesSettled();
  if (isHosted()) {
    signal?.throwIfAborted();
    return tabEvaluationStatuses();
  }
  const statuses = await request<"listEvaluationStatuses">("/work/evaluation-statuses", { signal });
  // Null is a game whose saved evaluation could not be read.
  if (!isRecord(statuses) || !Object.values(statuses).every((status) =>
    status === null || evaluationStatuses.has(status))) {
    throw new ApiError(unreadableResponse, 200);
  }
  return statuses;
}

export async function saveMyTeam(
  team: operations["saveMyTeam"]["requestBody"]["content"]["application/json"],
  signal?: AbortSignal,
) {
  if (isHosted()) {
    signal?.throwIfAborted();
    tabTeam = structuredClone(team);
    return;
  }
  teamSave = request<"saveMyTeam">("/work/my-team", jsonPut(team, signal));
  return teamSave;
}

/**
 * Which copy of a game's work a page reads and saves (docs/LIVE_SHARING.md): the person's own, with `room` null, or
 * someone else's shared game. Work made in one copy only ever goes to that copy, whenever its save runs.
 */
export interface WorkCopy {
  gameId: string;
  room: string | null;
  /** Someone else signed in on this page since: nothing of this copy is sent any more. */
  closed?: boolean;
}

export const ownCopy = (gameId: string): WorkCopy => ({ gameId, room: null });
/** One name for each copy, for what a page keeps of it in memory. */
export const copyKey = ({ gameId, room }: WorkCopy) => room === null ? `own:${gameId}` : `room:${room}`;

// The person's own shared game for each game: their own work is kept there while they share it.
const ownRooms = new Map<string, string>();
// While the first invite is on its way, keep the version it sent as the base for both editors.
// Their next save goes to the room, or stays in the tab if sharing failed.
const sharing = new Map<string, Promise<Room>>();
// Someone else's shared games this page was taken out of. Their work is never read or saved again.
const closedRooms = new Set<string>();
const closedListeners = new Set<(copy: WorkCopy) => void>();
export const goneWords = "Not saved: that game is no longer shared with you.";

/** Keeps the person's own work on a game in their own shared game, or where it always was when null. */
export function keepOwnWorkIn(gameId: string, roomId: string | null) {
  if (roomId === null) ownRooms.delete(gameId);
  else ownRooms.set(gameId, roomId);
}

/** Someone else's shared game is open: its work can be read and saved. */
export function openRoomWork(roomId: string) {
  closedRooms.delete(roomId);
}

/**
 * Taken out of someone else's shared game: what this page made there and could not save yet is dropped, and nothing
 * more is sent there, so it can't land in another copy either.
 */
export function closeRoomWork(gameId: string, roomId: string) {
  closedRooms.add(roomId);
  closedListeners.forEach((listener) => listener({ gameId, room: roomId }));
}

/** Told when a copy's work can no longer be saved. */
export function onCopyClosed(listener: (copy: WorkCopy) => void) {
  closedListeners.add(listener);
  return () => { closedListeners.delete(listener); };
}

// The copies the person here has open or has had open. A save goes out as whoever is signed in by then, so once that is
// someone else these are closed, and the next person gets copies of their own, also of the very same game.
const openedCopies = new Map<string, WorkCopy>();

export function reviewCopy(gameId: string, room: string | null): WorkCopy {
  const copy: WorkCopy = { gameId, room };
  const key = copyKey(copy);
  const opened = openedCopies.get(key);
  if (opened) return opened;
  openedCopies.set(key, copy);
  return copy;
}

export const isCopyClosed = (copy: WorkCopy) => copy.closed || (copy.room !== null && closedRooms.has(copy.room));

/** The shared game a copy's work is in now, or null for the person's own work where it always was. */
function roomOf(copy: WorkCopy) {
  if (isCopyClosed(copy)) throw new ApiError(goneWords, 403);
  return copy.room ?? ownRooms.get(copy.gameId) ?? null;
}

/** The evaluation and drawings this tab keeps on the hosted site, to start a shared game with. */
export function workInTab(gameId: string) {
  return { evaluation: tabDocuments.evaluation.get(gameId) ?? null, drawings: tabDocuments.drawings.get(gameId) ?? null };
}

function gameWorkPath(copy: WorkCopy, kind: WorkKind) {
  const room = kind === "questions" ? null : roomOf(copy);
  return room ? `/rooms/${encodeURIComponent(room)}/${kind}` : `/work/games/${encodeURIComponent(copy.gameId)}/${kind}`;
}

export async function getGameWork<Kind extends WorkKind>(gameId: string, kind: Kind, signal?: AbortSignal) {
  if (isHosted()) return readTabWork(tabDocuments[kind].get(gameId), signal);
  return request<WorkReads[Kind]>(gameWorkPath(ownCopy(gameId), kind), { signal });
}

export async function saveGameWork<Kind extends WorkKind>(
  gameId: string, kind: Kind, document: WorkDocument<Kind>, signal?: AbortSignal,
) {
  if (isHosted()) {
    signal?.throwIfAborted();
    tabDocuments[kind].set(gameId, structuredClone(document));
    return;
  }
  return request<"saveEvaluation" | "saveDrawings" | "saveQuestions">(
    gameWorkPath(ownCopy(gameId), kind), jsonPut(document, signal),
  );
}

/**
 * Where a copy's evaluation or drawings are: in the tab, for the person's own work on the hosted site, or at the
 * service's path. The room is read once, so a read or save and what it keeps go to the same place.
 */
function workPlace(copy: WorkCopy, kind: "evaluation" | "drawings") {
  const room = roomOf(copy);
  return {
    inTab: isHosted() && room === null,
    path: room ? `/rooms/${encodeURIComponent(room)}/${kind}` : `/work/games/${encodeURIComponent(copy.gameId)}/${kind}`,
    room,
  };
}

/** The saved evaluation and its version. The version is null on the hosted sample site, where only this tab writes. */
export async function getEvaluation(copy: WorkCopy, signal?: AbortSignal) {
  const place = workPlace(copy, "evaluation");
  if (place.inTab) return { document: readTabWork(tabDocuments.evaluation.get(copy.gameId), signal), etag: null };
  const response = await requestResponse(place.path, { signal, cache: "no-store" });
  const etag = response.headers.get("ETag");
  if (!etag) throw new ApiError("The saved evaluation could not be read.", response.status);
  const document: WorkDocument<"evaluation"> = await readJson(response, signal);
  keepRoomWork(place.room, "evaluation", document);
  return { document, etag };
}

/**
 * Saves the evaluation over the version it was made from (null when nothing was saved yet) and returns the new
 * version. If it was saved from another tab since, the service answers 412 and nothing is written.
 */
export async function saveEvaluation(copy: WorkCopy, document: WorkDocument<"evaluation">, etag: string | null) {
  if (copy.room === null && sharing.has(copy.gameId)) await sharing.get(copy.gameId)?.catch(() => {});
  const place = workPlace(copy, "evaluation");
  if (place.inTab) {
    await saveGameWork(copy.gameId, "evaluation", document);
    return null;
  }
  const options = jsonPut(document);
  const headers = new Headers(options.headers);
  if (etag === null) headers.set("If-None-Match", "*");
  else headers.set("If-Match", etag);
  const response = await requestResponse(place.path, { ...options, headers });
  keepRoomWork(place.room, "evaluation", document);
  return response.headers.get("ETag");
}

export async function getDrawings(copy: WorkCopy, signal?: AbortSignal) {
  const place = workPlace(copy, "drawings");
  if (place.inTab) return { document: readTabWork(tabDocuments.drawings.get(copy.gameId), signal), etag: null };
  const response = await requestResponse(place.path, { signal, cache: "no-store" });
  const etag = response.headers.get("ETag");
  if (!etag) throw new ApiError("The saved drawings for this game could not be read.", response.status);
  const document: WorkDocument<"drawings"> = await readJson(response, signal);
  keepRoomWork(place.room, "drawings", document);
  return { document, etag };
}

export async function saveDrawings(copy: WorkCopy, document: WorkDocument<"drawings">, etag: string | null) {
  if (copy.room === null && sharing.has(copy.gameId)) await sharing.get(copy.gameId)?.catch(() => {});
  const place = workPlace(copy, "drawings");
  if (place.inTab) return saveGameWork(copy.gameId, "drawings", document);
  const options = jsonPut(document);
  const headers = new Headers(options.headers);
  if (etag === null) headers.set("If-None-Match", "*");
  else headers.set("If-Match", etag);
  await request<"saveDrawings">(place.path, { ...options, headers });
  keepRoomWork(place.room, "drawings", document);
}

type AuthBody<Operation extends "signIn" | "createAccount" | "forgotPassword"> =
  operations[Operation]["requestBody"]["content"]["application/json"];

function postJson(body: unknown, signal?: AbortSignal): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal };
}

/** A ticket that opens the live connection of a shared game once, within half a minute (docs/LIVE_SHARING.md). */
export function getLiveTicket(roomId: string) {
  return request<"getLiveTicket">(`/rooms/${encodeURIComponent(roomId)}/ticket`, { method: "POST" });
}

/** Little homie's note on a snapshot of the open game. Nothing is saved by it. */
export function writeSnapshotNote(gameId: string, body: components["schemas"]["SnapshotNoteRequest"], signal?: AbortSignal) {
  return request<"writeSnapshotNote">(`/games/${encodeURIComponent(gameId)}/snapshot-note`, postJson(body, signal));
}

export async function getSession(signal?: AbortSignal) {
  const coach = await request<"getSession">("/auth/session", { signal });
  // Who was here before someone signed in in another tab isn't who is here now.
  signal?.throwIfAborted();
  personHere(coach, false);
  return coach;
}

export function signIn(details: AuthBody<"signIn">) {
  const signedIn = request<"signIn">("/auth/sign-in", postJson(details));
  signingIn = signedIn.catch(() => undefined);
  return announceSignIn(signedIn);
}

export function createAccount(details: AuthBody<"createAccount">) {
  return announceSignIn(request<"createAccount">("/auth/create-account", postJson(details)));
}

export function forgotPassword(details: AuthBody<"forgotPassword">) {
  return request<"forgotPassword">("/auth/forgot-password", postJson(details));
}

// What sends the last changes of each open editor.
const lastSaves = new Set<() => unknown>();
// How long signing out waits for them: a service that doesn't answer can't keep someone signed in.
const lastSaveTime = 3000;

/** Called before someone signs out, while their work can still be saved. Gives back what ends it. */
export function beforeSignOut(save: () => unknown) {
  lastSaves.add(save);
  return () => { lastSaves.delete(save); };
}

export async function signOut() {
  await Promise.race([
    Promise.allSettled([...lastSaves].map((save) => save())).then(evaluationSavesSettled),
    new Promise((resolve) => setTimeout(resolve, lastSaveTime)),
  ]);
  try {
    await request<"signOut">("/auth/sign-out", { method: "POST" });
  } catch (error) {
    // The button still ends the browser session when the service says it has already ended.
    if (!(error instanceof ApiError && error.status === 401)) throw error;
  }
  personLeft();
}

/**
 * Told when someone else may be at the page next, so what one person asked little homie never shows to another
 * (D-068): someone signed out with the button, here or in another tab, or someone else is signed in now. `signedIn`
 * is true when they signed in on this page: a question waiting for that is theirs. A session that ended forgets
 * nothing by itself, so the same person can carry on.
 */
export const personLeftEvent = "scouter:person-left";
export type PersonLeft = CustomEvent<{ signedIn: boolean }>;

/** Someone signed out with the button, here or in another tab, or someone else signed in. */
export function personLeft(signedIn = false) {
  tabDocuments.questions.clear();
  window.dispatchEvent(new CustomEvent(personLeftEvent, { detail: { signedIn } }) satisfies PersonLeft);
}

// Whose work this page holds: whoever signed in on it last, also after they signed out. What was made before anyone
// signed in goes to the first who does.
let holder: string | null = null;
let people = 0;
const hereListeners = new Set<(email: string) => void>();

type TabWork = ReturnType<typeof workInTab>;
/**
 * The person's own work on a game as the tab last gave it to their shared game, or took it back from there. Without a
 * `roomId` none of it is to be added to any shared game.
 */
type Given = TabWork & { roomId: string | null };
// On the hosted site, for each game. What the tab has beyond it was made outside the shared game, signed out or before
// signing in, and is added to it when the person is back in it.
const given = new Map<string, Given>();
const sameWork = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// On the hosted site, what each person who was here left in the tab, for when they are back.
const leftInTab = new Map<string, {
  evaluation: Map<string, WorkDocument<"evaluation">>; drawings: Map<string, WorkDocument<"drawings">>; given: Map<string, Given>;
}>();

const emailKey = (email: string) => email.trim().toLowerCase();

/** Whether this page holds the work of someone with another email. */
export const isSomeoneElse = (email: string) => holder !== null && holder !== emailKey(email);

/** Goes up when someone else signs in on this page than before, so what shows a person's work can start again. */
export const peopleHere = () => people;

/**
 * For work that waits for answers: the check it gets throws once someone else is signed in than as it began, so an
 * answer that comes late keeps nothing of the person before in the tab of the next.
 */
export function samePersonHere() {
  const person = people;
  return () => {
    if (people !== person) throw new DOMException("Someone else signed in.", "AbortError");
  };
}

/** Told who signed in, each time the page finds out. */
export function onPersonHere(listener: (email: string) => void) {
  hereListeners.add(listener);
  return () => { hereListeners.delete(listener); };
}

/**
 * Someone else signed in than whose work this page holds. Nobody sees or sends what isn't theirs: the work in the tab
 * is put away for its own person, and what wasn't saved yet is dropped.
 */
function startFresh(before: string, now: string) {
  people += 1;
  for (const copy of openedCopies.values()) {
    copy.closed = true;
    closedListeners.forEach((listener) => listener(copy));
  }
  openedCopies.clear();
  ownRooms.clear();
  sharing.clear();
  roomWork.clear();
  const { evaluation, drawings } = tabDocuments;
  // Whoever comes next may have written in the tab before they signed in. So what the tab holds now stays in it for the
  // person before them, and is never added to that person's shared game, where others would read it.
  const held = new Set([...evaluation.keys(), ...drawings.keys()]);
  leftInTab.set(before, {
    evaluation: new Map(evaluation), drawings: new Map(drawings),
    given: new Map([...held].map((gameId): [string, Given] => [gameId, { roomId: null, ...workInTab(gameId) }])),
  });
  evaluation.clear();
  drawings.clear();
  given.clear();
  const theirs = leftInTab.get(now);
  theirs?.evaluation.forEach((document, gameId) => evaluation.set(gameId, document));
  theirs?.drawings.forEach((document, gameId) => drawings.set(gameId, document));
  theirs?.given.forEach((work, gameId) => given.set(gameId, work));
}

function personHere({ email }: Coach, signedInHere: boolean) {
  const here = emailKey(email);
  const before = holder;
  holder = here;
  if (before !== null && before !== here) startFresh(before, here);
  hereListeners.forEach((listener) => listener(here));
  if (before !== null && before !== here) personLeft(signedInHere);
}

/**
 * Told whoever signed in, wherever on the page: on the hosted site little homie's own sign-in and the sign-in page
 * share one session, so signing in on either makes the other ready.
 */
export const signedInEvent = "scouter:signed-in";
type Coach = components["schemas"]["SignedIn"];

async function announceSignIn(signingIn: Promise<Coach>) {
  const coach = await signingIn;
  personHere(coach, true);
  window.dispatchEvent(new CustomEvent<Coach>(signedInEvent, { detail: coach }));
  return coach;
}

// Working on a game together (docs/LIVE_SHARING.md).

type Room = components["schemas"]["Room"];
type RoomWork = { evaluation: WorkDocument<"evaluation"> | null; drawings: WorkDocument<"drawings"> | null };

/**
 * What the page does when a shared game's calls say it is gone. The hosted site keeps shared games in memory, so after
 * it restarts they answer 404 until this tab opens the game again; `restore` does, and says whether it worked. `lost`
 * is told when the person can no longer open the game, and `refused` when the service refused a save there, as it does
 * for someone changed to Can view.
 */
export interface RoomWatch {
  restore: (roomId: string) => Promise<boolean>;
  lost: (roomId: string) => void;
  refused?: (roomId: string) => void;
}

let roomWatch: RoomWatch | null = null;

export function watchRooms(watch: RoomWatch | null) {
  roomWatch = watch;
}

// The calls that open a shared game. A 404 from the member list can be someone already gone, not the whole game.
const opensRoom = new Set(["evaluation", "drawings", "ticket"]);

/** Runs a call, and for a shared game's call opens the game again or reports it lost as its answer says. */
function inRoom<T>(path: string, options: RequestInit, run: () => Promise<T>): Promise<T> {
  const match = roomCall.exec(path);
  // Other calls run as they are, without waiting a turn more.
  return match && roomWatch ? recoverRoom(match, roomWatch, options, run) : run();
}

async function recoverRoom<T>(match: RegExpExecArray, watch: RoomWatch, options: RequestInit, run: () => Promise<T>) {
  const roomId = decodeURIComponent(match[1]);
  const isGone = (error: unknown) => error instanceof ApiError && error.fromService && error.status === 404
    && !isNothingSaved(error);
  const report = (error: unknown) => {
    const reading = !options.method || options.method === "GET";
    const refused = error instanceof ApiError && error.fromService && error.status === 403;
    if (opensRoom.has(match[2]) && (isGone(error) || (reading && refused))) watch.lost(roomId);
    else if (opensRoom.has(match[2]) && refused) watch.refused?.(roomId);
  };
  try {
    return await run();
  } catch (error) {
    if (isGone(error) && isHosted() && await watch.restore(roomId)) {
      try {
        return await run();
      } catch (again) {
        report(again);
        throw again;
      }
    }
    report(error);
    throw error;
  }
}

// On the hosted site, the last evaluation and drawings this tab read or saved in each shared game, to open it again
// with after a restart. Kept in memory only, as the tab's own work is.
const roomWork = new Map<string, RoomWork>();

function keepRoomWork<Kind extends "evaluation" | "drawings">(roomId: string | null, kind: Kind, document: WorkDocument<Kind>) {
  if (!roomId || !isHosted()) return;
  const kept = roomWork.get(roomId) ?? { evaluation: null, drawings: null };
  roomWork.set(roomId, { ...kept, [kind]: structuredClone(document) });
}

/** The work this tab last had in a shared game, or for the owner only, their own work. */
export function roomWorkInTab(roomId: string, gameId: string, role: Room["role"]): RoomWork {
  const own = role === "owner" ? workInTab(gameId) : { evaluation: null, drawings: null };
  const kept = roomWork.get(roomId);
  return { evaluation: kept?.evaluation ?? own.evaluation, drawings: kept?.drawings ?? own.drawings };
}

function isMember(value: unknown) {
  return isRecord(value) && nonemptyText(value.id) && typeof value.email === "string" && nullableText(value.name)
    && (value.role === "owner" || value.role === "edit" || value.role === "view") && typeof value.joined === "boolean";
}

function requireRoom(room: Room) {
  if (!isRecord(room) || !nonemptyText(room.id) || !nonemptyText(room.game_id) || typeof room.owner !== "string"
    || !(room.role === "owner" || room.role === "edit" || room.role === "view") || !nonemptyText(room.grant)
    || !Array.isArray(room.members) || !room.members.every(isMember)) {
    throw new ApiError(unreadableResponse, 200);
  }
  return room;
}

const roomPath = (roomId: string) => `/rooms/${encodeURIComponent(roomId)}`;

/** Every shared game the signed-in person is in, their own first. */
export async function listRooms(signal?: AbortSignal) {
  const rooms = await request<"listRooms">("/rooms", { signal });
  if (!Array.isArray(rooms)) throw new ApiError(unreadableResponse, 200);
  return rooms.map(requireRoom);
}

/** Shares a game, or gives back the person's share of it. The hosted site's work is in the tab, so it comes along. */
export async function shareGame(gameId: string) {
  const pending = sharing.get(gameId);
  if (pending) return pending;
  const work = isHosted() ? workInTab(gameId) : { evaluation: null, drawings: null };
  const stillHere = samePersonHere();
  const start = request<"shareGame">("/rooms", postJson({ game_id: gameId, ...work })).then((answer) => {
    stillHere();
    return requireRoom(answer);
  });
  if (!isHosted()) return start;
  sharing.set(gameId, start);
  try {
    const room = await start;
    keepOwnWorkIn(gameId, room.id);
    return room;
  } finally {
    if (sharing.get(gameId) === start) sharing.delete(gameId);
  }
}

export async function restoreRoom(body: operations["restoreRoom"]["requestBody"]["content"]["application/json"]) {
  return requireRoom(await request<"restoreRoom">("/rooms/restore", postJson(body)));
}

/**
 * Invites someone, or sends their invite again. With `keep`, someone already on the list stays with the access they
 * have. Without `send` the link comes back and no email goes out.
 */
export async function inviteMember(roomId: string, email: string, role: components["schemas"]["GivenRole"],
  { keep = false, send = true }: { keep?: boolean; send?: boolean } = {}) {
  const invite = await request<"inviteMember">(`${roomPath(roomId)}/members`, postJson({
    email, role, ...(keep && { keep }), ...(!send && { send }),
  }));
  if (!isRecord(invite) || !isMember(invite.member) || !nonemptyText(invite.link) || typeof invite.sent !== "boolean") {
    throw new ApiError(unreadableResponse, 200);
  }
  return invite;
}

export async function changeMember(roomId: string, memberId: string, role: components["schemas"]["GivenRole"]) {
  return requireRoom(await request<"changeMember">(`${roomPath(roomId)}/members/${encodeURIComponent(memberId)}`, {
    ...postJson({ role }), method: "PATCH",
  }));
}

export async function removeMember(roomId: string, memberId: string) {
  return requireRoom(await request<"removeMember">(`${roomPath(roomId)}/members/${encodeURIComponent(memberId)}`, {
    method: "DELETE",
  }));
}

/** What an invite says, before signing in. The token is the proof, so it goes in the body, never in an address. */
export async function openInvite(token: string, signal?: AbortSignal) {
  const details = await request<"openInvite">("/invites/open", postJson({ token }, signal));
  if (!isRecord(details) || typeof details.email !== "string" || typeof details.owner !== "string"
    || (details.role !== "edit" && details.role !== "view")) {
    throw new ApiError(unreadableResponse, 200);
  }
  return { ...details, joined: details.joined === true };
}

export async function acceptInvite(token: string) {
  return requireRoom(await request<"acceptInvite">("/invites/accept", postJson({ token })));
}

/** How far a shared game's evaluation is, for its card in the Library. */
export async function getRoomEvaluationStatus(roomId: string, signal?: AbortSignal) {
  const evaluation = await request<"getRoomEvaluation">(`${roomPath(roomId)}/evaluation`, { signal, cache: "no-store" });
  if (!isRecord(evaluation) || !evaluationStatuses.has(evaluation.status)) throw new ApiError(unreadableResponse, 200);
  return evaluation.status;
}

/**
 * On the hosted site, makes the work this tab last had in the person's own shared game their own work on that game
 * again, as when they sign out: it carries on in the tab from where the shared copy was.
 */
export function takeRoomWorkHome(gameId: string, roomId: string) {
  if (!isHosted()) return;
  const kept = roomWork.get(roomId);
  if (kept?.evaluation) tabDocuments.evaluation.set(gameId, structuredClone(kept.evaluation));
  if (kept?.drawings) tabDocuments.drawings.set(gameId, structuredClone(kept.drawings));
  given.set(gameId, { roomId, ...structuredClone(workInTab(gameId)) });
}

/**
 * What the tab has of the person's own work on a game that their shared game may not have, with what the tab last
 * gave to it or took from it (`base`, null when it never did). Null for each kind that has nothing new.
 */
export function tabWorkFor(gameId: string, roomId: string) {
  const tab = workInTab(gameId);
  const last = given.get(gameId);
  const base = last && (last.roomId === roomId || last.roomId === null) ? last : null;
  const since = <Kind extends keyof TabWork>(kind: Kind) => {
    const mine = tab[kind];
    return mine && !sameWork(mine, base?.[kind] ?? null) ? { tab: mine, base: base?.[kind] ?? null } : null;
  };
  return { evaluation: since("evaluation"), drawings: since("drawings") };
}

/**
 * The tab's own work of one kind, or both, is in the person's shared game now, as `work` has it: none of it is new there
 * any more. The other kind stays new until it is there too.
 */
export function tabWorkGiven(gameId: string, roomId: string, work: Partial<TabWork>) {
  if (work.evaluation) tabDocuments.evaluation.set(gameId, structuredClone(work.evaluation));
  if (work.drawings) tabDocuments.drawings.set(gameId, structuredClone(work.drawings));
  const last = given.get(gameId);
  const before = last && (last.roomId === roomId || last.roomId === null) ? last : { evaluation: null, drawings: null };
  given.set(gameId, { ...before, roomId, ...structuredClone(work) });
}
