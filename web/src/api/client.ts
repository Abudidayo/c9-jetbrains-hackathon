import type { components, operations } from "./schema";

type ResponseBody<Response> = Response extends { content: { "application/json": infer Body } } ? Body : void;

type SuccessBody<Responses> = {
  [Status in keyof Responses]: `${Status & (number | string)}` extends `2${string}`
    ? ResponseBody<Responses[Status]>
    : never;
}[keyof Responses];

const serviceUnavailable = "Could not reach the local match service. Check that it is running.";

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
    const message = typeof error?.detail === "string"
      ? error.detail
      : `The match service request failed (HTTP ${response.status}).`;
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return;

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

export function getMyTeam(signal?: AbortSignal) {
  return request<"getMyTeam">("/work/my-team", { signal });
}

export function listEvaluationStatuses(signal?: AbortSignal) {
  return request<"listEvaluationStatuses">("/work/evaluation-statuses", { signal });
}

export function saveMyTeam(
  team: operations["saveMyTeam"]["requestBody"]["content"]["application/json"],
  signal?: AbortSignal,
) {
  return request<"saveMyTeam">("/work/my-team", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(team),
    signal,
  });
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
