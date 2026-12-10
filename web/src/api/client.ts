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
  constructor(message: string, readonly status: number | null = null) {
    super(message);
    this.name = "ApiError";
  }
}

function request<Operation extends keyof operations>(
  path: string,
  options: RequestInit,
): Promise<SuccessBody<operations[Operation]["responses"]>>;
async function request(path: string, options: RequestInit): Promise<unknown> {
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
    const message = typeof error?.detail === "string" && error.detail.trim()
      ? error.detail
      : "The local match service could not answer. Check that it is running, then try again.";
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return;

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
function requireImportJob(job: ImportJob, status: number): ImportJob {
  const named = (value: unknown) => typeof value === "string" && value.trim() !== "";
  if (!named(job?.job_id) || !importStatuses.has(job.status) || typeof job.message !== "string"
    || (job.status === "failed" && !named(job.message))
    || !(job.game_id === undefined || job.game_id === null || typeof job.game_id === "string")) {
    throw new ApiError(unreadableResponse, status);
  }
  return job;
}

export function checkLibraryGame(pick: GamePick, signal?: AbortSignal) {
  return request<"checkLibraryGame">("/library/check", postJson(pick, signal));
}

export async function addLibraryGame(pick: GamePick, signal?: AbortSignal) {
  return requireImportJob(await request<"addLibraryGame">("/library/imports", postJson(pick, signal)), 202);
}

export async function getLibraryImport(jobId: string, signal?: AbortSignal) {
  const job = requireImportJob(await request<"getLibraryImport">(`/library/imports/${encodeURIComponent(jobId)}`, { signal }), 200);
  // A reply about another job can't say how this add is going.
  if (job.job_id !== jobId) throw new ApiError(unreadableResponse, 200);
  return job;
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

function usesTabWork() {
  return import.meta.env.VITE_SCOUTER_HOSTED === "1";
}

function readTabWork<T>(document: T | undefined, signal?: AbortSignal): T {
  signal?.throwIfAborted();
  if (document === undefined) throw new ApiError("No saved work here yet.", 404);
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
