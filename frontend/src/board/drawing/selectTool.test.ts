import { beforeEach, describe, expect, it } from "vitest";
import type { Rotation } from "@/maps";
import { useAppStore } from "@/store";
import selectTool from "@/board/stage/select.tool";
import { useDrawingStore } from "./drawingStore";
import {
  addItems,
  drawing,
  type drawings,
  expectValidBoard,
  items,
  note,
  pointerAt,
  resetBoard,
  screenOf,
  selected,
  targetOf,
  token,
  undoSteps,
} from "./testUtils";

const tool = selectTool;
const down = (at: { x: number; y: number }, init: Parameters<typeof pointerAt>[1] = {}) =>
  tool.onPointerDown?.(pointerAt(at, init));
const move = (at: { x: number; y: number }, init: Parameters<typeof pointerAt>[1] = {}) =>
  tool.onPointerMove?.(pointerAt(at, init));
const up = (at: { x: number; y: number }, init: Parameters<typeof pointerAt>[1] = {}) =>
  tool.onPointerUp?.(pointerAt(at, { buttons: 0, ...init }));

/** Press on an item (as the stage reports the target), drag to `to`, release. */
function dragItem(id: string, from: { x: number; y: number }, to: { x: number; y: number }, init = {}) {
  down(from, { target: targetOf(id), ...init });
  move(to, init);
  up(to, init);
}

beforeEach(() => {
  resetBoard(0);
  tool.onPointerCancel?.(pointerAt({ x: 0, y: 0 }));
});

const LINE = [5000, -5000, 6000, -5000];

describe("selecting", () => {
  it("is the default Select / pan tool: pans on empty map, picks items", () => {
    expect(tool.id).toBe("select");
    expect(tool.allowsPan).toBe(true);
  });

  it("a click on an item selects it, replacing the selection", () => {
    addItems(token("t", 4000, -4000), note("n", 6000, -7000));
    down({ x: 300, y: 300 }, { target: targetOf("t") });
    up({ x: 300, y: 300 });
    expect(selected()).toEqual(["t"]);
    down({ x: 500, y: 300 }, { target: targetOf("n") });
    up({ x: 500, y: 300 });
    expect(selected()).toEqual(["n"]);
    expect(undoSteps()).toBe(0);
  });

  it("works for every kind of item", () => {
    addItems(token("t", 0, 0), note("n", 0, 0), drawing("d", "arrow", [0, 0, 10, 10]));
    for (const id of ["t", "n", "d"]) {
      down({ x: 300, y: 300 }, { target: targetOf(id) });
      up({ x: 300, y: 300 });
      expect(selected()).toEqual([id]);
    }
  });

  it("Shift, Cmd and Ctrl click toggle an item in and out", () => {
    addItems(token("a", 1, 1), token("b", 2, 2), token("c", 3, 3));
    for (const [id, init] of [
      ["a", {}],
      ["b", { shiftKey: true }],
      ["c", { metaKey: true }],
    ] as const) {
      down({ x: 300, y: 300 }, { target: targetOf(id), ...init });
      up({ x: 300, y: 300 }, init);
    }
    expect(selected()).toEqual(["a", "b", "c"]);
    down({ x: 300, y: 300 }, { target: targetOf("b"), ctrlKey: true });
    up({ x: 300, y: 300 }, { ctrlKey: true });
    expect(selected()).toEqual(["a", "c"]);
    expect(undoSteps()).toBe(0);
  });

  it("a click on empty map clears the selection, but a drag on empty map (a pan) keeps it", () => {
    addItems(token("a", 1, 1));
    useAppStore.getState().setSelectedItems(["a"]);
    down({ x: 400, y: 400 });
    move({ x: 480, y: 420 });
    up({ x: 480, y: 420 });
    expect(selected()).toEqual(["a"]);
    down({ x: 400, y: 400 });
    up({ x: 401, y: 400 });
    expect(selected()).toEqual([]);
  });

  it("ignores a stale target (an item that is gone)", () => {
    down({ x: 400, y: 400 }, { target: targetOf("ghost") });
    up({ x: 400, y: 400 });
    expect(selected()).toEqual([]);
  });

  it("shows a move cursor over items", () => {
    expect(tool.cursor).toBeUndefined();
    move({ x: 300, y: 300 }, { buttons: 0, target: targetOf("x") });
    expect(tool.cursor).toBe("move");
    move({ x: 300, y: 300 }, { buttons: 0, target: null });
    expect(tool.cursor).toBeUndefined();
  });
});

describe("moving", () => {
  it("dragging an unselected item selects it and moves it as one undo step", () => {
    addItems(token("t", 5000, -5000));
    const start = screenOf({ x: 5000, y: -5000 });
    down(start, { target: targetOf("t") });
    for (let i = 1; i <= 10; i++) move({ x: start.x + i * 5, y: start.y + i * 3 });
    expect(undoSteps()).toBe(0);
    up({ x: start.x + 50, y: start.y + 30 });
    expect(undoSteps()).toBe(1);
    const moved = items()[0] as ReturnType<typeof token>;
    const wanted = pointerAt({ x: start.x + 50, y: start.y + 30 }).game;
    expect(moved.x).toBeCloseTo(wanted.x, 0);
    expect(moved.y).toBeCloseTo(wanted.y, 0);
    expectValidBoard();
    useAppStore.getState().undoBoard();
    expect(items()[0]).toMatchObject({ x: 5000, y: -5000 });
  });

  it("moves every selected item together, whichever kind, and one undo step puts them all back", () => {
    addItems(
      token("t", 5000, -5000),
      note("n", 6000, -6000),
      drawing("d", "line", [4000, -4000, 4500, -4500]),
    );
    useAppStore.getState().setSelectedItems(["t", "n", "d"]);
    const from = screenOf({ x: 5000, y: -5000 });
    dragItem("t", from, { x: from.x + 60, y: from.y - 40 });
    expect(undoSteps()).toBe(1);
    const game = (p: { x: number; y: number }) => pointerAt(p).game;
    const delta = {
      x: game({ x: from.x + 60, y: from.y - 40 }).x - game(from).x,
      y: game({ x: from.x + 60, y: from.y - 40 }).y - game(from).y,
    };
    const [t, n] = items() as [ReturnType<typeof token>, ReturnType<typeof note>];
    expect(t.x).toBeCloseTo(5000 + delta.x, 0);
    expect(t.y).toBeCloseTo(-5000 + delta.y, 0);
    expect(n.x).toBeCloseTo(6000 + delta.x, 0);
    expect(n.y).toBeCloseTo(-6000 + delta.y, 0);
    expect((items()[2] as ReturnType<typeof drawings>[number]).points[0]).toBeCloseTo(4000 + delta.x, 0);
    expect(selected()).toEqual(["t", "n", "d"]);
    useAppStore.getState().undoBoard();
    expect(items()[0]).toMatchObject({ x: 5000, y: -5000 });
    expect(items()[1]).toMatchObject({ x: 6000, y: -6000 });
  });

  it("a plain click on one item of a multi-selection selects just that item", () => {
    addItems(token("a", 1, 1), token("b", 2, 2));
    useAppStore.getState().setSelectedItems(["a", "b"]);
    down({ x: 300, y: 300 }, { target: targetOf("a") });
    up({ x: 300, y: 300 });
    expect(selected()).toEqual(["a"]);
    expect(undoSteps()).toBe(0);
  });

  it("a press that does not move beyond the click threshold moves nothing", () => {
    addItems(token("a", 5000, -5000));
    down({ x: 300, y: 300 }, { target: targetOf("a") });
    move({ x: 301, y: 302 });
    up({ x: 301, y: 302 });
    expect(items()[0]).toMatchObject({ x: 5000, y: -5000 });
    expect(undoSteps()).toBe(0);
  });

  it("Escape during a move puts everything back and records nothing", () => {
    addItems(token("a", 5000, -5000));
    down({ x: 300, y: 300 }, { target: targetOf("a") });
    move({ x: 400, y: 400 });
    expect(items()[0]).not.toMatchObject({ x: 5000 });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(items()[0]).toMatchObject({ x: 5000, y: -5000 });
    up({ x: 400, y: 400 });
    expect(undoSteps()).toBe(0);
    expect(useAppStore.getState().boardGestureBase).toBeNull();
  });

  it("a cancelled press (second finger) puts the item back", () => {
    addItems(token("a", 5000, -5000));
    down({ x: 300, y: 300 }, { target: targetOf("a") });
    move({ x: 400, y: 400 });
    tool.onPointerCancel?.(pointerAt({ x: 400, y: 400 }, { buttons: 0 }));
    expect(items()[0]).toMatchObject({ x: 5000, y: -5000 });
    expect(undoSteps()).toBe(0);
  });
});

describe("marquee", () => {
  const setup = () =>
    addItems(drawing("in", "line", LINE), token("tok", 5500, -3000), note("far", 12000, -12000));

  it("Shift + drag on empty map selects what the rectangle touches, and shows the rectangle", () => {
    setup();
    const a = screenOf({ x: 4000, y: -5600 });
    const b = screenOf({ x: 6500, y: -2500 });
    down(a, { shiftKey: true });
    move(b, { shiftKey: true });
    expect(useDrawingStore.getState().marquee).not.toBeNull();
    up(b, { shiftKey: true });
    expect(selected().sort()).toEqual(["in", "tok"]);
    expect(useDrawingStore.getState().marquee).toBeNull();
    expect(undoSteps()).toBe(0);
  });

  it("adds to the current selection", () => {
    setup();
    useAppStore.getState().setSelectedItems(["far"]);
    const a = screenOf({ x: 4000, y: -5600 });
    const b = screenOf({ x: 6500, y: -4500 });
    down(a, { shiftKey: true });
    move(b, { shiftKey: true });
    up(b, { shiftKey: true });
    expect(selected().sort()).toEqual(["far", "in"]);
  });

  it("works whichever corner it starts from", () => {
    setup();
    const a = screenOf({ x: 6500, y: -2500 });
    const b = screenOf({ x: 4000, y: -5600 });
    down(a, { shiftKey: true });
    move(b, { shiftKey: true });
    up(b, { shiftKey: true });
    expect(selected().sort()).toEqual(["in", "tok"]);
  });

  it("does not pan: with Shift held the tool does not allow panning", () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true }));
    expect(tool.allowsPan).toBe(false);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift", shiftKey: false }));
    expect(tool.allowsPan).toBe(true);
  });
});

describe("double-clicking a note", () => {
  it("opens the editor on it", () => {
    addItems(note("n", 5000, -5000, "Smoke"));
    const at = screenOf({ x: 5000, y: -5000 });
    down(at, { target: targetOf("n"), timeStamp: 1000 });
    up(at);
    expect(useDrawingStore.getState().noteEditor).toBeNull();
    down(at, { target: targetOf("n"), timeStamp: 1200 });
    up(at);
    expect(useDrawingStore.getState().noteEditor).toMatchObject({ id: "n", isNew: false, text: "Smoke" });
  });

  it("two slow clicks are not a double click", () => {
    addItems(note("n", 5000, -5000, "Smoke"));
    const at = screenOf({ x: 5000, y: -5000 });
    down(at, { target: targetOf("n"), timeStamp: 1000 });
    up(at);
    down(at, { target: targetOf("n"), timeStamp: 2500 });
    up(at);
    expect(useDrawingStore.getState().noteEditor).toBeNull();
  });
});

// The four rotations a view can have: the keys are tested in selectionActions.test.ts.
describe("rotations", () => {
  it.each([0, 90, 180, 270] as Rotation[])(
    "moving follows the pointer on screen at rotation %i",
    (rotation) => {
      resetBoard(rotation);
      addItems(token("t", 5000, -5000));
      const from = screenOf({ x: 5000, y: -5000 });
      dragItem("t", from, { x: from.x + 40, y: from.y });
      const after = screenOf(items()[0] as ReturnType<typeof token>);
      expect(after.x - from.x).toBeCloseTo(40, 0);
      expect(after.y - from.y).toBeCloseTo(0, 0);
    },
  );
});
