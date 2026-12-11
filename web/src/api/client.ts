import type { components, operations } from "./schema";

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

// A fresh document gets fresh memory, including on reload or in a duplicated tab.
let tabTeam: MyTeam | undefined;
const tabDocuments: { [Kind in WorkKind]: Map<string, WorkDocument<Kind>> } = {
  evaluation: new Map(),
  drawings: new Map(),
  questions: new Map(),
};

const serviceUnavailable = "Could not reach the local match service. Check that it is running.";
const unreadableResponse = "The match service returned an unreadable response.";

export const signedOutEvent = "scouter:signed-out";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    // True only for the service's own error answers: JSON with a detail, sent instead of doing the request.
    // A plain answer from something in between, such as the development server's proxy after losing the
    // connection, or from the service's server after an unexpected failure, does not show what was done.
    readonly fromService = false,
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

function request<Operation extends keyof operations>(
  path: string,
  options: RequestInit,
): Promise<SuccessBody<operations[Operation]["responses"]>>;
async function request(path: string, options: RequestInit): Promise<unknown> {
  const response = await requestResponse(path, options);
  return response.status === 204 ? undefined : readJson(response, options.signal);
}

async function requestResponse(path: string, options: RequestInit) {
  const { signal } = options;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, options);
  } catch {
    signal?.throwIfAborted();
    throw new ApiError(serviceUnavailable);
  }

  if (response.status === 502) {
    throw new ApiError(serviceUnavailable, response.status);
  }
  if (!response.ok) {
    signal?.throwIfAborted();
    if (response.status === 401) window.dispatchEvent(new Event(signedOutEvent));
    const error: { detail?: unknown } | null = await response.json().catch(() => null);
    signal?.throwIfAborted();
    const detail = error?.detail;
    let message = "The local match service could not answer. Check that it is running, then try again.";
    if (typeof detail === "string" && detail.trim()) {
      message = detail;
    } else if (response.status === 422 && Array.isArray(detail)) {
      message = detail.some((issue) => issue?.loc?.[0] === "body" && issue.loc[1] === "path")
        ? "Enter the full path to a game file or folder."
        : "Some information was missing or invalid. Check the details and try again.";
    }
    const fromService = typeof error === "object" && error !== null && "detail" in error;
    throw new ApiError(message, response.status, fromService);
  }

  return response;
}

async function readJson(response: Response, signal?: AbortSignal | null) {
  try {
    return await response.json();
  } catch {
    signal?.throwIfAborted();
    throw new ApiError(unreadableResponse, response.status);
  }
}

export function listGames(signal?: AbortSignal) {
  return request<"listGames">("/games", { signal });
}

type GamePick = operations["checkLibraryGame"]["requestBody"]["content"]["application/json"];
type ImportJob = components["schemas"]["ImportJob"];
const importStatuses = new Set<ImportJob["status"]>(["checking", "copying", "done", "failed"]);

// A reply the page can follow names the job and one of its four statuses, and has a message, which a
// failed job must fill with the reason to show the coach.
function requireImportJob(job: ImportJob, status: number, gameId?: string | null): ImportJob {
  const named = (value: unknown) => typeof value === "string" && value.trim() !== "";
  if (!named(job?.job_id) || !importStatuses.has(job.status) || typeof job.message !== "string"
    || (job.status === "failed" && !named(job.message))
    || (job.game_id != null && (!named(job.game_id) || (gameId != null && job.game_id !== gameId)))) {
    throw new ApiError(unreadableResponse, status);
  }
  return job;
}

export async function checkLibraryGame(pick: GamePick, signal?: AbortSignal) {
  const result = await request<"checkLibraryGame">("/library/check", postJson(pick, signal));
  const reported = result?.game_id;
  const cardId = result?.game?.id;
  if (!result || (reported != null && cardId != null && cardId !== reported)) {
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

export async function getGame(gameId: operations["getGame"]["parameters"]["path"]["game_id"], signal?: AbortSignal) {
  const detail = await request<"getGame">(`/games/${encodeURIComponent(gameId)}`, { signal });
  if (detail?.game?.id !== gameId) throw new ApiError(unreadableResponse, 200);
  return detail;
}

export function getRound(
  gameId: operations["getRoundTimeline"]["parameters"]["path"]["game_id"],
  roundNumber: operations["getRoundTimeline"]["parameters"]["path"]["round_number"],
  signal?: AbortSignal,
) {
  return request<"getRoundTimeline">(`/games/${encodeURIComponent(gameId)}/rounds/${roundNumber}`, { signal });
}

export function getEconomy(
  gameId: operations["getEconomy"]["parameters"]["path"]["game_id"],
  signal?: AbortSignal,
) {
  return request<"getEconomy">(`/games/${encodeURIComponent(gameId)}/stats/economy`, { signal });
}

export function getGameDuels(
  gameId: operations["getGameDuels"]["parameters"]["path"]["game_id"],
  signal?: AbortSignal,
) {
  return request<"getGameDuels">(`/games/${encodeURIComponent(gameId)}/stats/duels`, { signal });
}

function usesTabWork() {
  return import.meta.env.VITE_SCOUTER_HOSTED === "1";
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
  if (usesTabWork()) return readTabWork(tabTeam, signal);
  return request<"getMyTeam">("/work/my-team", { signal });
}

export async function listEvaluationStatuses(signal?: AbortSignal): Promise<EvaluationStatuses> {
  if (usesTabWork()) {
    signal?.throwIfAborted();
    return Object.fromEntries(Array.from(tabDocuments.evaluation, ([gameId, { status }]) => [gameId, status]));
  }
  return request<"listEvaluationStatuses">("/work/evaluation-statuses", { signal });
}

export async function saveMyTeam(
  team: operations["saveMyTeam"]["requestBody"]["content"]["application/json"],
  signal?: AbortSignal,
) {
  if (usesTabWork()) {
    signal?.throwIfAborted();
    tabTeam = structuredClone(team);
    return;
  }
  return request<"saveMyTeam">("/work/my-team", jsonPut(team, signal));
}

function gameWorkPath(gameId: string, kind: WorkKind) {
  return `/work/games/${encodeURIComponent(gameId)}/${kind}`;
}

export async function getGameWork<Kind extends WorkKind>(gameId: string, kind: Kind, signal?: AbortSignal) {
  if (usesTabWork()) return readTabWork(tabDocuments[kind].get(gameId), signal);
  return request<WorkReads[Kind]>(gameWorkPath(gameId, kind), { signal });
}

export async function saveGameWork<Kind extends WorkKind>(
  gameId: string, kind: Kind, document: WorkDocument<Kind>, signal?: AbortSignal,
) {
  if (usesTabWork()) {
    signal?.throwIfAborted();
    tabDocuments[kind].set(gameId, structuredClone(document));
    return;
  }
  return request<"saveEvaluation" | "saveDrawings" | "saveQuestions">(gameWorkPath(gameId, kind), jsonPut(document, signal));
}

export async function getDrawings(gameId: string, signal?: AbortSignal) {
  if (usesTabWork()) return { document: readTabWork(tabDocuments.drawings.get(gameId), signal), etag: null };
  const response = await requestResponse(gameWorkPath(gameId, "drawings"), { signal, cache: "no-store" });
  const etag = response.headers.get("ETag");
  if (!etag) throw new ApiError("The saved drawings for this game could not be read.", response.status);
  const document: WorkDocument<"drawings"> = await readJson(response, signal);
  return { document, etag };
}

export function saveDrawings(gameId: string, document: WorkDocument<"drawings">, etag: string | null) {
  if (usesTabWork()) return saveGameWork(gameId, "drawings", document);
  const options = jsonPut(document);
  const headers = new Headers(options.headers);
  if (etag === null) headers.set("If-None-Match", "*");
  else headers.set("If-Match", etag);
  return request<"saveDrawings">(gameWorkPath(gameId, "drawings"), { ...options, headers });
}

type AuthBody<Operation extends "signIn" | "createAccount" | "forgotPassword"> =
  operations[Operation]["requestBody"]["content"]["application/json"];

function postJson(body: unknown, signal?: AbortSignal): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal };
}

export function getSession(signal?: AbortSignal) {
  return request<"getSession">("/auth/session", { signal });
}

export function signIn(details: AuthBody<"signIn">) {
  return request<"signIn">("/auth/sign-in", postJson(details));
}

export function createAccount(details: AuthBody<"createAccount">) {
  return request<"createAccount">("/auth/create-account", postJson(details));
}

export function forgotPassword(details: AuthBody<"forgotPassword">) {
  return request<"forgotPassword">("/auth/forgot-password", postJson(details));
}

export function signOut() {
  return request<"signOut">("/auth/sign-out", { method: "POST" });
}
