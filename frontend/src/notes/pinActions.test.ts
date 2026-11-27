import { afterEach, beforeEach, describe, expect, it } from "vitest";
import arrowTool from "@/board/drawing/arrow.tool";
import { commitNoteEditor, setNoteEditorText, startNewNote } from "@/board/drawing/noteEditing";
import penTool from "@/board/drawing/pen.tool";
import {
  addItems,
  drawing,
  expectValidBoard,
  items,
  note,
  pointerAt,
  screenOf,
  token,
  undoSteps,
} from "@/board/drawing/testUtils";
import { placeToken } from "@/board/tokens/placement";
import { useAppStore } from "@/store";
import type { BoardItem } from "@/store/boardEditSlice";
import { installBoardEffects, withoutAutoPin } from "./boardEffects";
import { useNotesStore } from "./notesStore";
import { WHOLE_ROUND } from "./pin";
import { pinItems, pinTarget, setPinWindow, unpinItems } from "./pinActions";
import { bindBoard, board, gappyMatch, pin, resetNotesWorld, SAMPLE, seekTo } from "./testSupport";

const state = () => useAppStore.getState();
const pinOf = (id: string) => items().find((item) => item.id === id)!.pin;
const withPin = (item: BoardItem, value: ReturnType<typeof pin> | null): BoardItem => ({
  ...item,
  pin: value,
});

let stop: (() => void) | null = null;
beforeEach(() => {
  resetNotesWorld();
  stop = null;
});
afterEach(() => stop?.());

describe("pinning the selection", () => {
  beforeEach(() => {
    addItems(note("n", 1, 1), drawing("d", "arrow", [5000, -5000, 6000, -5000]), token("t", 2, 2));
    seekTo(1, 27_000);
  });

  it("pins every item to the round number and time on screen, with the default window, as one undo step", () => {
    expect(pinItems(["n", "d", "t"])).toBe(true);
    for (const id of ["n", "d", "t"]) expect(pinOf(id)).toEqual({ round: 2, t_ms: 27_000, window_ms: 5000 });
    expect(undoSteps()).toBe(1);
    expectValidBoard();
    state().undoBoard();
    expect(items().every((item) => item.pin === null)).toBe(true);
    state().redoBoard();
    expect(pinOf("d")).toEqual({ round: 2, t_ms: 27_000, window_ms: 5000 });
  });

  it("points the board at the loaded match when it names none, and keeps it afterwards", () => {
    expect(board().match_ref).toBeNull();
    pinItems(["n"]);
    expect(board().match_ref).toEqual({ match_id: "synthetic-ascent-001", source_kind: "synthetic" });
    state().undoBoard();
    expect(board().match_ref).not.toBeNull(); // metadata, not an item edit
    expectValidBoard();
  });

  it("the round is the NUMBER of the round on screen, not its index", () => {
    const match = gappyMatch();
    resetNotesWorld(match);
    addItems(note("n", 1, 1));
    seekTo(1, 4000); // index 1 is round 9
    pinItems(["n"]);
    expect(pinOf("n")).toMatchObject({ round: 9, t_ms: 4000 });
  });

  it("unpins as one undo step, and unpinning nothing adds none", () => {
    pinItems(["n", "d"]);
    unpinItems(["n", "d"]);
    expect(pinOf("n")).toBeNull();
    expect(undoSteps()).toBe(2);
    unpinItems(["n", "t"]);
    expect(undoSteps()).toBe(2);
  });

  it("re-pinning moves an item to the new moment and keeps the window it had", () => {
    pinItems(["n"], 10_000);
    seekTo(1, 40_000);
    pinItems(["n"]);
    expect(pinOf("n")).toEqual({ round: 2, t_ms: 40_000, window_ms: 10_000 });
  });

  it("changes the window of pinned items only, including 'whole round', as one undo step", () => {
    pinItems(["n", "d"]);
    const steps = undoSteps();
    setPinWindow(["n", "d", "t"], 2000);
    expect(pinOf("n")?.window_ms).toBe(2000);
    expect(pinOf("t")).toBeNull();
    expect(undoSteps()).toBe(steps + 1);
    setPinWindow(["n"], WHOLE_ROUND);
    // Round 2 lasts 96 s and the pin is at 27 s: 69 s reaches the end.
    expect(pinOf("n")).toEqual({ round: 2, t_ms: 27_000, window_ms: 69_000 });
    setPinWindow(["n"], WHOLE_ROUND);
    expect(undoSteps()).toBe(steps + 2); // unchanged: no step
    expectValidBoard();
  });

  it("refuses to pin without a match, naming why", () => {
    state().clearMatch();
    const target = pinTarget(state());
    expect(!target.ok && target.reason).toContain("Load a match");
    expect(pinItems(["n"])).toBe(false);
    expect(undoSteps()).toBe(0);
  });

  it("refuses to pin to another match while the board has pins, but a board without pins may be pointed anew", () => {
    pinItems(["n"]);
    state().setMatch(gappyMatch());
    const target = pinTarget(state());
    expect(target).toMatchObject({ ok: false });
    expect(!target.ok && target.reason).toContain("synthetic-ascent-001");
    expect(pinItems(["d"])).toBe(false);

    state().setMatch(SAMPLE);
    unpinItems(["n"]);
    state().setMatch(gappyMatch());
    expect(pinItems(["d"])).toBe(true);
    expect(board().match_ref?.match_id).toBe("gappy-match");
  });
});

describe("Pin new items", () => {
  beforeEach(() => {
    stop = installBoardEffects();
    useNotesStore.getState().setPinNewItems(true);
    bindBoard();
    seekTo(1, 27_000);
  });
  const PINNED = { round: 2, t_ms: 27_000, window_ms: 5000 };

  it("is off until asked for, and pausing mid-round does not switch it on", () => {
    useNotesStore.getState().setPinNewItems(false);
    addItems(note("plain", 1, 1));
    expect(pinOf("plain")).toBeNull();
    expect(useNotesStore.getInitialState().pinNewItems).toBe(false);
  });

  it("pins a token as it is placed, in the same single undo step", () => {
    const placed = placeToken({ token_type: "agent", agent: "Omen" }, "attack", { x: 1000, y: -1000 });
    expect(pinOf(placed.id)).toEqual(PINNED);
    expect(undoSteps()).toBe(1);
    state().undoBoard();
    expect(items()).toHaveLength(0);
    state().redoBoard();
    expect(pinOf(placed.id)).toEqual(PINNED);
    expectValidBoard();
  });

  it("pins a drawn arrow, and the stroke is still one undo step", () => {
    const from = screenOf({ x: 5000, y: -5000 });
    const to = screenOf({ x: 7000, y: -4000 });
    arrowTool.onPointerDown?.(pointerAt(from));
    arrowTool.onPointerMove?.(pointerAt({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }));
    arrowTool.onPointerMove?.(pointerAt(to));
    arrowTool.onPointerUp?.(pointerAt(to, { buttons: 0 }));
    expect(items()).toHaveLength(1);
    expect(items()[0]!.pin).toEqual(PINNED);
    expect(undoSteps()).toBe(1);
    state().undoBoard();
    expect(items()).toHaveLength(0);
  });

  it("pins a freehand stroke too", () => {
    const a = screenOf({ x: 4000, y: -4000 });
    penTool.onPointerDown?.(pointerAt(a));
    for (let i = 1; i <= 8; i++)
      penTool.onPointerMove?.(pointerAt({ x: a.x + i * 12, y: a.y + (i % 2) * 14 }));
    penTool.onPointerUp?.(pointerAt({ x: a.x + 96, y: a.y }, { buttons: 0 }));
    expect(items()[0]).toMatchObject({ shape: "freehand", pin: PINNED });
    expect(undoSteps()).toBe(1);
  });

  it("pins a note when it is written", () => {
    startNewNote({ x: 3000, y: -3000 });
    setNoteEditorText("Watch the flank");
    commitNoteEditor();
    expect(items()[0]).toMatchObject({ kind: "note", text: "Watch the flank", pin: PINNED });
    expect(undoSteps()).toBe(1);
    expectValidBoard();
  });

  it("does not pin what already existed when it comes back (undo of a delete, redo)", () => {
    useNotesStore.getState().setPinNewItems(false);
    addItems(note("old", 1, 1));
    useNotesStore.getState().setPinNewItems(true);
    state().removeBoardItems(["old"]);
    state().undoBoard();
    expect(items().map((item) => item.id)).toEqual(["old"]);
    expect(pinOf("old")).toBeNull();
  });

  it("pins the exact clock time while playing, not the throttled copy", () => {
    state().seek(1, 20_000, { play: true });
    const exact = Math.round(state().tMs);
    startNewNote({ x: 1, y: 1 });
    setNoteEditorText("Now");
    commitNoteEditor();
    expect(pinOf(items()[0]!.id)?.round).toBe(2);
    expect(Math.abs((pinOf(items()[0]!.id)?.t_ms ?? 0) - exact)).toBeLessThan(500);
    state().pause();
  });

  it("does nothing when no pin can be made (no match, or another match with pins)", () => {
    state().clearMatch();
    addItems(note("a", 1, 1));
    expect(pinOf("a")).toBeNull();
    state().setMatch(SAMPLE);
    addItems(withPin(note("p", 1, 1), pin(1, 0)));
    state().setMatch(gappyMatch());
    addItems(note("b", 1, 1));
    expect(pinOf("b")).toBeNull();
  });

  it("can be held back for things that add items unpinned on purpose", () => {
    withoutAutoPin(() => addItems(note("quiet", 1, 1)));
    expect(pinOf("quiet")).toBeNull();
    addItems(note("loud", 1, 1));
    expect(pinOf("loud")).toEqual(PINNED);
  });

  it("sets the board's match_ref when it creates the first pin", () => {
    state().setBoardMatchRef(null);
    addItems(note("first", 1, 1));
    expect(board().match_ref?.match_id).toBe("synthetic-ascent-001");
  });
});
