import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import { SessionContext, type Coach } from "../../auth/session";
import { useHeatmapState } from "./useHeatmapState";

// Invented games: this one, another shared with the guest, and one that is not.
const thisGame = inventedGame.id;
const theirs = "invented-theirs";
const notTheirs = "invented-not-theirs";
const person = (guest: boolean): Coach => ({ name: "Invented Person", email: "person@example.test", guest });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Which addresses the Heatmap asked. The heat answers never come: only what is asked counts here. */
function standIn() {
  const asked: string[] = [];
  let answerLibrary: (() => void) | undefined;
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    asked.push(url);
    if (url === "/api/games") {
      return new Promise<Response>((resolve) => {
        answerLibrary = () => resolve(Response.json({
          games: [{ ...inventedGame }, { ...inventedGame, id: theirs }],
          unreadable: [],
        }));
      });
    }
    return new Promise<Response>(() => {});
  }));
  return { asked, answerLibrary: () => act(() => answerLibrary?.()) };
}

function heatmap(guest: boolean) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SessionContext value={{ coach: person(guest), setCoach: () => {} }}>{children}</SessionContext>
  );
  const view = renderHook(() => useHeatmapState(thisGame, [], "a", true), { wrapper });
  // As when following someone who added games: their choice is put on this page.
  act(() => view.result.current.restore({
    team_id: "a", player_id: null, side: "defender", part: null, kind: "positions", rounds: null,
    other_games: [theirs, notTheirs],
  }));
  return view;
}

// Several games are asked for together; this game alone, as before the games were added, has its own address.
const heatAsked = (asked: string[]) => asked.filter((url) => url.startsWith("/api/stats/heatmap"));

it("asks someone invited only for the games shared with them, once it knows which those are", async () => {
  const service = standIn();
  const { result } = heatmap(true);
  await waitFor(() => expect(service.asked).toContain("/api/games"));
  // Nothing is asked while their games are read, and nothing of a game they can't open is said to be in the picture.
  expect(heatAsked(service.asked)).toEqual([]);
  expect(result.current.otherGames).toEqual([]);
  expect(result.current.answer.loading).toBe(true);

  await service.answerLibrary();
  await waitFor(() => expect(heatAsked(service.asked)).toHaveLength(1));
  const url = new URL(heatAsked(service.asked)[0], "http://invented.test");
  expect(url.searchParams.getAll("game_id").sort()).toEqual([thisGame, theirs].sort());
  expect(service.asked.join(" ")).not.toContain(notTheirs);
  expect(result.current.otherGames).toEqual([theirs]);
  expect(result.current.drawn.otherGames).toEqual([theirs]);
});

it("asks the coach for every game added, without reading the Library", async () => {
  const service = standIn();
  const { result } = heatmap(false);
  await waitFor(() => expect(heatAsked(service.asked)).toHaveLength(1));
  const url = new URL(heatAsked(service.asked)[0], "http://invented.test");
  expect(url.searchParams.getAll("game_id").sort()).toEqual([thisGame, theirs, notTheirs].sort());
  expect(service.asked).not.toContain("/api/games");
  expect(result.current.otherGames).toEqual([theirs, notTheirs]);
});

// Both addresses: this game alone, and several games together.
const anyHeat = (asked: string[]) => asked.filter((url) => url.includes("/stats/heatmap"));

it("drops a game someone was taken out of from the games added, at the next filter and at Try again", async () => {
  const asked: string[] = [];
  let library = [thisGame, theirs];
  let removed = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asked.push(url);
    if (url === "/api/games") return Response.json({ games: library.map((id) => ({ ...inventedGame, id })), unreadable: [] });
    // Once taken out, a game of theirs is refused.
    if (removed && url.includes(theirs)) return Response.json({ detail: "You can only open the games shared with you." }, { status: 403 });
    return new Promise<Response>(() => {});
  }));
  const { result } = heatmap(true);
  await waitFor(() => expect(anyHeat(asked).at(-1)).toContain(theirs));
  expect(result.current.otherGames).toEqual([theirs]);
  const before = anyHeat(asked).length;

  // Taken out of that game: the next filter reads their games again, and the game drops out before anything is asked.
  library = [thisGame];
  removed = true;
  act(() => result.current.setPart("before_plant"));
  await waitFor(() => expect(anyHeat(asked)).toHaveLength(before + 1));
  expect(anyHeat(asked).at(-1)).toContain("part=before_plant");
  expect(anyHeat(asked).at(-1)).not.toContain(theirs);
  expect(result.current.otherGames).toEqual([]);
  expect(result.current.answer.error).toBeNull();

  // Taken out between the read and the question: Try again reads them again, and asks without it.
  library = [thisGame, theirs];
  act(() => result.current.setOtherGames([theirs]));
  await waitFor(() => expect(result.current.answer.error).not.toBeNull());
  library = [thisGame];
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.otherGames).toEqual([]));
  expect(anyHeat(asked).at(-1)).not.toContain(theirs);
  expect(result.current.answer.error).toBeNull();
});
