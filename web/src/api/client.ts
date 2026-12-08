import type { components, operations } from "./schema";

type ApiResponse<Operation extends keyof operations> =
  operations[Operation]["responses"][200]["content"]["application/json"];

const serviceUnavailable = "Could not reach the local match service. Check that it is running.";

export class ApiError extends Error {
  constructor(message: string, readonly status: number | null = null) {
    super(message);
    this.name = "ApiError";
  }
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { signal });
  } catch {
    signal?.throwIfAborted();
    throw new ApiError(serviceUnavailable);
  }

  if (response.status === 502) {
    throw new ApiError(serviceUnavailable, response.status);
  }
  if (response.status !== 200) {
    const error: components["schemas"]["ErrorResponse"] | null = await response.json().catch(() => null);
    signal?.throwIfAborted();
    const message = typeof error?.detail === "string"
      ? error.detail
      : `The match service request failed (HTTP ${response.status}).`;
    throw new ApiError(message, response.status);
  }

  try {
    return await response.json();
  } catch {
    signal?.throwIfAborted();
    throw new ApiError("The match service returned an unreadable response.", response.status);
  }
}

export function listGames(signal?: AbortSignal) {
  return get<ApiResponse<"listGames">>("/games", signal);
}

export function getGame(gameId: operations["getGame"]["parameters"]["path"]["game_id"], signal?: AbortSignal) {
  return get<ApiResponse<"getGame">>(`/games/${encodeURIComponent(gameId)}`, signal);
}

export function getRound(
  gameId: operations["getRoundTimeline"]["parameters"]["path"]["game_id"],
  roundNumber: operations["getRoundTimeline"]["parameters"]["path"]["round_number"],
  signal?: AbortSignal,
) {
  return get<ApiResponse<"getRoundTimeline">>(`/games/${encodeURIComponent(gameId)}/rounds/${roundNumber}`, signal);
}
