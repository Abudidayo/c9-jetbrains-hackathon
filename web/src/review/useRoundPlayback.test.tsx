import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getRound } from "../api/client";
import type { components } from "../api/schema";
import { useRoundPlayback, type PlayOptions } from "./useRoundPlayback";

vi.mock("../api/client", () => ({ getRound: vi.fn() }));

type Round = components["schemas"]["Round"];

// Three invented rounds, each 60 seconds long. The barriers dropped after 20 seconds in the first two; the third
// round's drop was not recorded.
const rounds = [20, 20, null].map((drop, index) => ({
  number: index + 1,
  started_at: `2030-01-01T10:0${index}:00Z`,
  ended_at: `2030-01-01T10:0${index + 1}:00Z`,
  clock: { barriers_drop: drop },
})) as unknown as Round[];

let frames: FrameRequestCallback[] = [];
let now = 0;

/** Lets the clock run for some seconds, in the steps it takes at most. */
function run(seconds: number) {
  for (let left = seconds; left > 0; left -= 0.25) {
    now += 250;
    act(() => { frames.splice(0).forEach(frame => frame(now)); });
  }
}

async function play(options: PlayOptions, address = "") {
  const { result } = renderHook(() => useRoundPlayback("invented-game", rounds, new URLSearchParams(address), options));
  await waitFor(() => expect(result.current.request.data).not.toBeNull());
  return result;
}

beforeEach(() => {
  frames = [];
  now = 0;
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
  vi.mocked(getRound).mockResolvedValue({ players: [], events: [], abilities: [], missing: {} } as never);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("opens a round at its barrier drop when the buy phase is skipped, and never guesses a drop", async () => {
  const player = await play({ skipBuy: true, autoNext: true });
  expect(player.current.seconds).toBe(20);
  act(() => player.current.selectRound(1));
  expect(player.current).toMatchObject({ index: 1, seconds: 20 });
  // No drop in the record: the round's start.
  act(() => player.current.selectRound(2));
  expect(player.current).toMatchObject({ index: 2, seconds: 0 });
});

it("opens a round at its start when the buy phase is kept", async () => {
  const player = await play({ skipBuy: false, autoNext: true });
  expect(player.current.seconds).toBe(0);
  act(() => player.current.selectRound(1));
  expect(player.current).toMatchObject({ index: 1, seconds: 0 });
});

it("opens at the moment the address names, whatever the settings", async () => {
  const player = await play({ skipBuy: true, autoNext: true }, "round=2&seconds=5");
  expect(player.current).toMatchObject({ index: 1, seconds: 5 });
});

it("plays on into the next round, from its barrier drop", async () => {
  const player = await play({ skipBuy: true, autoNext: true }, "round=1&seconds=58");
  act(() => player.current.toggle());
  run(3);
  await waitFor(() => expect(player.current).toMatchObject({ index: 1, playing: true }));
  expect(player.current.seconds).toBeGreaterThanOrEqual(20);
});

it("stops at the end of the round when the next one should not follow", async () => {
  const player = await play({ skipBuy: true, autoNext: false }, "round=1&seconds=58");
  act(() => player.current.toggle());
  run(3);
  expect(player.current).toMatchObject({ index: 0, seconds: 60, playing: false });
});

it("steps fast forward through 2x and 4x, and leaves slow motion for it", async () => {
  const player = await play({ skipBuy: true, autoNext: true });
  const speeds = [1, 2, 3].map(() => { act(() => player.current.fastForward()); return player.current.speed; });
  expect(speeds).toEqual([2, 4, 1]);
  act(() => player.current.setSlow(true));
  expect(player.current.speed).toBe(0.5);
  act(() => player.current.fastForward());
  expect(player.current.speed).toBe(2);
});
