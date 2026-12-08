import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useCallback } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getGame, listGames } from "./client";
import { inventedGame, inventedGameList } from "./fixtures";
import type { components } from "./schema";
import { useApi } from "./useApi";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("returns loading before the game list arrives, then the typed data", async () => {
  fetchMock.mockResolvedValue(Response.json(inventedGameList));

  const { result, rerender } = renderHook(() => useApi(listGames));
  expect(result.current).toEqual({ loading: true, data: null, error: null });

  await waitFor(() => expect(result.current).toEqual({
    loading: false,
    data: inventedGameList,
    error: null,
  }));
  rerender();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("returns the client error once loading fails", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

  const { result } = renderHook(() => useApi(listGames));
  await waitFor(() => expect(result.current).toMatchObject({
    loading: false,
    data: null,
    error: {
      name: "ApiError",
      message: "Could not reach the local match service. Check that it is running.",
    },
  }));
});

it("cancels the previous request and ignores its late result when the game changes", async () => {
  const first = {
    game: inventedGame,
    rounds: null,
    missing: { rounds: "No round records were available for this game." },
  } satisfies components["schemas"]["GameDetail"];
  const second = {
    ...first,
    game: { ...inventedGame, id: "invented-practice-two" },
  } satisfies components["schemas"]["GameDetail"];

  let resolveFirst!: (response: Response) => void;
  const pendingFirst = new Promise<Response>((resolve) => {
    resolveFirst = resolve;
  });
  fetchMock.mockReturnValueOnce(pendingFirst).mockResolvedValueOnce(Response.json(second));

  function useSelectedGame(gameId: string) {
    const load = useCallback((signal: AbortSignal) => getGame(gameId, signal), [gameId]);
    return useApi(load);
  }

  const { result, rerender } = renderHook(useSelectedGame, { initialProps: first.game.id });
  const firstSignal = fetchMock.mock.calls[0][1]?.signal;
  expect(firstSignal?.aborted).toBe(false);

  rerender(second.game.id);
  expect(firstSignal?.aborted).toBe(true);
  expect(result.current).toEqual({ loading: true, data: null, error: null });
  await waitFor(() => expect(result.current.data).toEqual(second));

  await act(async () => resolveFirst(Response.json(first)));
  expect(result.current.data).toEqual(second);
});

it("cancels a pending request when the component unmounts", () => {
  fetchMock.mockImplementation(() => new Promise(() => {}));
  const { unmount } = renderHook(() => useApi(listGames));
  const signal = fetchMock.mock.calls[0][1]?.signal;
  expect(signal?.aborted).toBe(false);

  unmount();
  expect(signal?.aborted).toBe(true);
});
