import sample from "@fixtures/match-timeline.sample.json";
import { resetBoard } from "@/board/drawing/testUtils";
import { createBoardPersistence, setBoardPersistence } from "@/board/persistence/persistence";
import { createMemoryBoardStorage, createSafeBoardStorage } from "@/board/persistence/boardStorage";
import type { BoardDoc } from "@/contract/board-doc";
import type { MatchTimeline } from "@/contract/match-timeline";
import { playbackClock } from "@/playback/clock/playbackClock";
import { buildMatch } from "@/playback/testing/syntheticMatch";
import { useAppStore } from "@/store";
import { useNotesStore } from "./notesStore";
import type { PinData } from "./pin";
import { matchRefOf } from "./visibility";

/** The synthetic sample match: 3 rounds (numbers 1, 2, 3), map Ascent, id `synthetic-ascent-001`. */
export const SAMPLE = sample as unknown as MatchTimeline;

/**
 * A fictional two-round match whose round NUMBERS are 5 and 9 (indexes 0 and 1): numbers and indexes differ, which is
 * exactly what a pin must not confuse. Id `gappy-match`.
 */
export function gappyMatch(): MatchTimeline {
  const base = buildMatch({ rounds: 2, players: 2, hz: 2, durationMs: 20_000 });
  return {
    ...base,
    match: { ...base.match, id: "gappy-match" },
    rounds: base.rounds.map((round, i) => ({ ...round, number: i === 0 ? 5 : 9 })),
  };
}

/** A fresh store (empty Ascent board, stage measured), a fresh notes UI state, and the match loaded, paused at 0. */
export function resetNotesWorld(match: MatchTimeline | null = SAMPLE): void {
  playbackClock.pause();
  resetBoard(0);
  useNotesStore.setState(useNotesStore.getInitialState(), true);
  setBoardPersistence(
    createBoardPersistence({
      storage: createSafeBoardStorage(createMemoryBoardStorage(), createMemoryBoardStorage()),
    }),
  );
  if (match) useAppStore.getState().setMatch(match);
}

export const pin = (round: number, tMs: number, windowMs = 5000): PinData => ({
  round,
  t_ms: tMs,
  window_ms: windowMs,
});

/** Points the board at a match, as the first pin does. */
export function bindBoard(match: MatchTimeline = SAMPLE): void {
  useAppStore.getState().setBoardMatchRef(matchRefOf(match));
}

export const board = (): BoardDoc => useAppStore.getState().board!;
export const seekTo = (roundIndex: number, tMs: number) =>
  useAppStore.getState().seek(roundIndex, tMs, { play: false });
