import { beforeEach, describe, expect, it } from "vitest";
import { validateBoardDoc } from "@/contract/validate";
import { DEFAULT_COLOR } from "@/board/drawing/drawingStore";
import { createEmptyBoard } from "@/store/boardSlice";
import { getMapById, normalizedToGame } from "@/maps";
import { useAppStore } from "@/store";
import { analyzeMatch } from "@/feedback";
import { buildMatch, cast, repeatRounds } from "../testBuilder";
import { addObservationToNotes, canAddToNotes, NOTE_PIN_WINDOW_MS, noteForObservation } from "./addToNotes";
import { sampleMatch, sampleReport } from "./testSupport";

const state = () => useAppStore.getState();
const order = () => sampleReport().observations.find((o) => o.kind === "opening_utility_order")!;

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  state().setMatch(sampleMatch);
});

describe("noteForObservation", () => {
  it("is the sentence at the first moment, pinned to it, in the default colour", () => {
    const note = noteForObservation(sampleMatch, order());
    expect(note).toMatchObject({
      kind: "note",
      text: order().sentence,
      x: 4877.6,
      y: -4230.5,
      color: DEFAULT_COLOR,
      pin: { round: 1, t_ms: 24_000, window_ms: NOTE_PIN_WINDOW_MS },
    });
    expect(NOTE_PIN_WINDOW_MS).toBe(5000);
    expect(note.id).not.toBe("");
  });

  it("goes to the middle of the map when the first moment has no position", () => {
    const match = buildMatch(
      repeatRounds(3, (n) => [
        cast(10_000, "red1", "Dark Cover", null),
        cast(12_000 + n, "red2", "Flash", null),
      ]),
      { mapId: sampleMatch.match.map.id },
    );
    const observation = analyzeMatch(match).observations.find((o) => o.kind === "opening_utility_order")!;
    const centre = normalizedToGame(getMapById(sampleMatch.match.map.id!)!, { nx: 0.5, ny: 0.5 });
    const note = noteForObservation(match, observation);
    expect([note.x, note.y]).toEqual([Math.round(centre.x * 10) / 10, Math.round(centre.y * 10) / 10]);
    expect(note.pin).toEqual({ round: 1, t_ms: 10_000, window_ms: 5000 });
  });
});

describe("addObservationToNotes", () => {
  it("adds one schema-valid note as one undo step and ties the board to the match", () => {
    expect(state().board!.match_ref).toBeNull();
    expect(addObservationToNotes(sampleMatch, order())).toBe(true);

    const board = state().board!;
    expect(board.items).toHaveLength(1);
    expect(board.items[0]).toMatchObject({ kind: "note", pin: { round: 1, t_ms: 24_000, window_ms: 5000 } });
    expect(board.match_ref).toEqual({ match_id: "synthetic-ascent-001", source_kind: "synthetic" });
    const result = validateBoardDoc(board);
    expect(result.ok, result.ok ? "" : result.errors.join("\n")).toBe(true);

    expect(state().boardPast).toHaveLength(1);
    state().undoBoard();
    expect(state().board!.items).toEqual([]);
    expect(state().boardPast).toHaveLength(0);
  });

  it("keeps a board that already points at this match", () => {
    state().setBoardMatchRef({ match_id: "synthetic-ascent-001", source_kind: "synthetic" });
    expect(addObservationToNotes(sampleMatch, order())).toBe(true);
    expect(state().board!.match_ref).toEqual({ match_id: "synthetic-ascent-001", source_kind: "synthetic" });
  });

  it("adds nothing to a board tied to another match, or on another map", () => {
    state().setBoardMatchRef({ match_id: "another-match", source_kind: "vrf" });
    expect(canAddToNotes(state().board, sampleMatch)).toEqual({
      ok: false,
      reason: "The board is tied to a different match.",
    });
    expect(addObservationToNotes(sampleMatch, order())).toBe(false);
    expect(state().board!.items).toEqual([]);

    state().replaceBoard(createEmptyBoard({ id: "some-other-map-id", name: "Elsewhere" }));
    expect(canAddToNotes(state().board, sampleMatch)).toEqual({
      ok: false,
      reason: "The board is on a different map than this match.",
    });
    expect(addObservationToNotes(sampleMatch, order())).toBe(false);
    expect(state().board!.match_ref).toBeNull();
  });

  it("has nowhere to add to without a board", () => {
    state().replaceBoard(null);
    expect(canAddToNotes(null, sampleMatch).ok).toBe(false);
    expect(addObservationToNotes(sampleMatch, order())).toBe(false);
  });
});
