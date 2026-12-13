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
    const error: components["schemas"]["ErrorResponse"] | null = await response.json().catch(() => null);
    signal?.throwIfAborted();
    const message = typeof error?.detail === "string"
      ? error.detail
      : `The match service request failed (HTTP ${response.status}).`;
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
    throw new ApiError("The match service returned an unreadable response.", response.status);
  }
}

export function listGames(signal?: AbortSignal) {
  return request<"listGames">("/games", { signal });
}

export function getGame(gameId: operations["getGame"]["parameters"]["path"]["game_id"], signal?: AbortSignal) {
  return request<"getGame">(`/games/${encodeURIComponent(gameId)}`, { signal });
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

/** Where players were in one game. Every layer, team and player comes back at once, so those switch without asking again. */
export function getGameHeatmap(
  gameId: operations["getGameHeatmap"]["parameters"]["path"]["game_id"],
  filters: HeatFilters,
  signal?: AbortSignal,
) {
  return request<"getGameHeatmap">(`/games/${encodeURIComponent(gameId)}/stats/heatmap${heatQuery(filters)}`, { signal });
}

/** The same across several games. The service answers 422 when they are not all on one map. */
export function getHeatmap(gameIds: string[], filters: HeatFilters, signal?: AbortSignal) {
  return request<"getHeatmap">(`/stats/heatmap${heatQuery(filters, gameIds)}`, { signal });
}

type UtilityQuery = NonNullable<operations["getGameUtility"]["parameters"]["query"]>;

/** Where and when each ability was used in one game, counted by the service over the side and part asked for. */
export function getGameUtility(
  gameId: operations["getGameUtility"]["parameters"]["path"]["game_id"],
  filters: Pick<UtilityQuery, "side" | "part">,
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  if (filters.side) query.set("side", filters.side);
  if (filters.part) query.set("part", filters.part);
  const search = query.size ? `?${query}` : "";
  return request<"getGameUtility">(`/games/${encodeURIComponent(gameId)}/stats/utility${search}`, { signal });
}

function usesTabWork() {
  return import.meta.env.VITE_SCOUTER_HOSTED === "1";
}

/** The hosted sample site saves no coach work on the service. Work is kept in this tab's memory and a reload clears it. */
export function keepsWorkInTab() {
  return usesTabWork();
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
  if (usesTabWork()) return readTabWork(tabTeam, signal);
  return request<"getMyTeam">("/work/my-team", { signal });
}

export async function listEvaluationStatuses(signal?: AbortSignal): Promise<EvaluationStatuses> {
  await evaluationSavesSettled();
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

/** The saved evaluation and its version. The version is null on the hosted sample site, where only this tab writes. */
export async function getEvaluation(gameId: string, signal?: AbortSignal) {
  if (usesTabWork()) return { document: readTabWork(tabDocuments.evaluation.get(gameId), signal), etag: null };
  const response = await requestResponse(gameWorkPath(gameId, "evaluation"), { signal, cache: "no-store" });
  const etag = response.headers.get("ETag");
  if (!etag) throw new ApiError("The saved evaluation could not be read.", response.status);
  const document: WorkDocument<"evaluation"> = await readJson(response, signal);
  return { document, etag };
}

/**
 * Saves the evaluation over the version it was made from (null when nothing was saved yet) and returns the new
 * version. If it was saved from another tab since, the service answers 412 and nothing is written.
 */
export async function saveEvaluation(gameId: string, document: WorkDocument<"evaluation">, etag: string | null) {
  if (usesTabWork()) {
    await saveGameWork(gameId, "evaluation", document);
    return null;
  }
  const options = jsonPut(document);
  const headers = new Headers(options.headers);
  if (etag === null) headers.set("If-None-Match", "*");
  else headers.set("If-Match", etag);
  const response = await requestResponse(gameWorkPath(gameId, "evaluation"), { ...options, headers });
  return response.headers.get("ETag");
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

function postJson(body: unknown): RequestInit {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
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
