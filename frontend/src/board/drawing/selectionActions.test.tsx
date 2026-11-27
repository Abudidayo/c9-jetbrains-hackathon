import { act, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import type { Drawing } from "@/contract/board-doc";
import type { Rotation } from "@/maps";
import { useAppStore } from "@/store";
import {
  DUPLICATE_OFFSET_PX,
  NUDGE_BIG_PX,
  clearSelection,
  deleteSelection,
  duplicateSelection,
  nudgeSelection,
  restyleSelection,
  selectAll,
} from "./selectionActions";
import { useSelectionKeyboard } from "./useSelectionKeyboard";
import {
  addItems,
  drawing,
  drawings,
  expectValidBoard,
  items,
  note,
  resetBoard,
  screenOf,
  selected,
  token,
  undoSteps,
} from "./testUtils";

const select = (...ids: string[]) => useAppStore.getState().setSelectedItems(ids);
const tokenAt = (id: string) => items().find((item) => item.id === id) as ReturnType<typeof token>;

describe("deleting", () => {
  beforeEach(() => resetBoard(0));

  it("removes the selection (any kinds) as one undo step and clears it", () => {
    addItems(token("t", 1, 1), note("n", 2, 2), drawing("d", "line", [0, 0, 5, 5]), token("keep", 9, 9));
    select("t", "n", "d");
    deleteSelection();
    expect(items().map((item) => item.id)).toEqual(["keep"]);
    expect(selected()).toEqual([]);
    expect(undoSteps()).toBe(1);
    useAppStore.getState().undoBoard();
    expect(items()).toHaveLength(4);
  });

  it("does nothing with an empty selection", () => {
    addItems(token("t", 1, 1));
    deleteSelection();
    expect(items()).toHaveLength(1);
    expect(undoSteps()).toBe(0);
  });
});

describe("nudging", () => {
  // "Up" must move things up on the screen whatever the view rotation: the game's axes turn with the view.
  it.each([0, 90, 180, 270] as Rotation[])("moves by screen pixels at rotation %i", (rotation) => {
    resetBoard(rotation);
    addItems(token("t", 5000, -5000));
    select("t");
    const before = screenOf(tokenAt("t"));
    const cases = [
      ["up", { x: 0, y: -1 }],
      ["down", { x: 0, y: 1 }],
      ["left", { x: -1, y: 0 }],
      ["right", { x: 1, y: 0 }],
    ] as const;
    for (const [direction, vector] of cases) {
      const start = screenOf(tokenAt("t"));
      nudgeSelection(direction);
      const end = screenOf(tokenAt("t"));
      expect(end.x - start.x).toBeCloseTo(vector.x, 4);
      expect(end.y - start.y).toBeCloseTo(vector.y, 4);
    }
    // Shift: a bigger step.
    nudgeSelection("right", true);
    expect(screenOf(tokenAt("t")).x - before.x).toBeCloseTo(NUDGE_BIG_PX, 4);
    expectValidBoard();
  });

  it("moves tokens, notes and drawings together, and each nudge is one undo step", () => {
    resetBoard(90);
    addItems(
      token("t", 5000, -5000),
      note("n", 6000, -6000),
      drawing("d", "freehand", [1000, -1000, 1500, -1200, 2000, -1000]),
    );
    select("t", "n", "d");
    const before = items().map((item) =>
      item.kind === "drawing" ? screenOf({ x: item.points[0], y: item.points[1] }) : screenOf(item),
    );
    nudgeSelection("up", true);
    const after = items().map((item) =>
      item.kind === "drawing" ? screenOf({ x: item.points[0], y: item.points[1] }) : screenOf(item),
    );
    for (const [i, point] of after.entries()) {
      expect(point.x - before[i]!.x).toBeCloseTo(0, 4);
      expect(point.y - before[i]!.y).toBeCloseTo(-NUDGE_BIG_PX, 4);
    }
    expect(undoSteps()).toBe(1);
  });

  it("the step is in screen pixels: zoomed in, the same nudge moves less of the map", () => {
    resetBoard(0);
    addItems(token("t", 5000, -5000));
    select("t");
    nudgeSelection("right");
    const fitMove = tokenAt("t").y - -5000; // game y is screen x at rotation 0
    resetBoard(0);
    useAppStore.getState().zoomBy(4);
    addItems(token("t", 5000, -5000));
    select("t");
    nudgeSelection("right");
    expect(Math.abs(tokenAt("t").y + 5000)).toBeLessThan(Math.abs(fitMove) / 3);
  });

  it("does nothing with no selection", () => {
    resetBoard(0);
    addItems(token("t", 5000, -5000));
    nudgeSelection("up");
    expect(tokenAt("t")).toMatchObject({ x: 5000, y: -5000 });
    expect(undoSteps()).toBe(0);
  });
});

describe("duplicating", () => {
  it.each([0, 90, 180, 270] as Rotation[])(
    "copies with a small offset down and right on screen at rotation %i, and selects the copies",
    (rotation) => {
      resetBoard(rotation);
      addItems(
        token("t", 5000, -5000),
        note("n", 6000, -6000),
        drawing("d", "arrow", [1000, -1000, 2000, -2000]),
      );
      select("t", "d");
      duplicateSelection();
      expect(items()).toHaveLength(5);
      expect(undoSteps()).toBe(1);
      const copies = selected();
      expect(copies).toHaveLength(2);
      expect(copies.some((id) => ["t", "n", "d"].includes(id))).toBe(false);
      const copyToken = tokenAt(copies[0]!);
      expect(copyToken.kind).toBe("token");
      const a = screenOf(tokenAt("t"));
      const b = screenOf(copyToken);
      expect(b.x - a.x).toBeCloseTo(DUPLICATE_OFFSET_PX, 0);
      expect(b.y - a.y).toBeCloseTo(DUPLICATE_OFFSET_PX, 0);
      const copyArrow = items().find((item) => item.id === copies[1]) as Drawing;
      expect(copyArrow.shape).toBe("arrow");
      expect(copyArrow.points).toHaveLength(4);
      expect(copyArrow.color).toBe("#FF4655");
      expect(new Set(items().map((item) => item.id)).size).toBe(5);
      expectValidBoard();
      useAppStore.getState().undoBoard();
      expect(items()).toHaveLength(3);
    },
  );

  it("does nothing with no selection", () => {
    resetBoard(0);
    addItems(token("t", 1, 1));
    duplicateSelection();
    expect(items()).toHaveLength(1);
  });
});

describe("select all and clear", () => {
  it("selects every item and clears", () => {
    resetBoard(0);
    addItems(token("t", 1, 1), note("n", 2, 2));
    selectAll();
    expect(selected()).toEqual(["t", "n"]);
    clearSelection();
    expect(selected()).toEqual([]);
  });
});

describe("restyleSelection", () => {
  beforeEach(() => resetBoard(0));

  it("recolours drawings and notes, and sets the width of drawings only, as one undo step", () => {
    addItems(drawing("d", "line", [0, 0, 5, 5]), note("n", 1, 1), token("t", 2, 2));
    select("d", "n", "t");
    expect(restyleSelection({ color: "#3DDC84", width: 9 })).toBe(true);
    expect(drawings()[0]).toMatchObject({ color: "#3DDC84", width: 9 });
    expect(items()[1]).toMatchObject({ color: "#3DDC84" });
    expect(items()[2]).toEqual(token("t", 2, 2));
    expect(undoSteps()).toBe(1);
    expectValidBoard();
    useAppStore.getState().undoBoard();
    expect(drawings()[0]).toMatchObject({ color: "#FF4655", width: 5 });
  });

  it("records nothing when the style is already that", () => {
    addItems(drawing("d", "line", [0, 0, 5, 5]));
    select("d");
    expect(restyleSelection({ color: "#FF4655", width: 5 })).toBe(true);
    expect(undoSteps()).toBe(0);
  });

  it("reports false with nothing that can take the style, and a width does not apply to a note", () => {
    addItems(token("t", 1, 1), note("n", 2, 2));
    expect(restyleSelection({ color: "#FFFFFF" })).toBe(false);
    select("t");
    expect(restyleSelection({ color: "#FFFFFF" })).toBe(false);
    select("n");
    expect(restyleSelection({ width: 9 })).toBe(false);
    expect(restyleSelection({ color: "#000000" })).toBe(true);
    expect(undoSteps()).toBe(1);
  });
});

describe("keyboard", () => {
  function Host() {
    useSelectionKeyboard();
    return (
      <div>
        <input aria-label="field" />
        <button type="button">btn</button>
      </div>
    );
  }
  beforeEach(() => resetBoard(0));

  it("Delete and Backspace remove the selection; Ctrl+D duplicates; Ctrl+A selects all; Escape clears", async () => {
    const user = userEvent.setup();
    render(<Host />);
    addItems(token("t", 5000, -5000), note("n", 6000, -6000));
    act(() => select("t"));
    await user.keyboard("{Control>}d{/Control}");
    expect(items()).toHaveLength(3);
    await user.keyboard("{Control>}a{/Control}");
    expect(selected()).toHaveLength(3);
    await user.keyboard("{Escape}");
    expect(selected()).toEqual([]);
    act(() => select("n"));
    await user.keyboard("{Delete}");
    expect(items().map((item) => item.id)).not.toContain("n");
    act(() => select("t"));
    await user.keyboard("{Backspace}");
    expect(items().map((item) => item.id)).not.toContain("t");
  });

  it("arrow keys nudge the selection, Shift for ten pixels, and holding is one undo step", async () => {
    const user = userEvent.setup();
    render(<Host />);
    addItems(token("t", 5000, -5000));
    act(() => select("t"));
    const start = screenOf(tokenAt("t"));
    await user.keyboard("{ArrowRight}");
    expect(screenOf(tokenAt("t")).x - start.x).toBeCloseTo(1, 3);
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    expect(screenOf(tokenAt("t")).y - start.y).toBeCloseTo(10, 3);
    expect(undoSteps()).toBe(2);
    // A held key repeats: still one step.
    const ev = (type: string, init: KeyboardEventInit) =>
      window.dispatchEvent(new KeyboardEvent(type, { key: "ArrowLeft", bubbles: true, ...init }));
    const x0 = screenOf(tokenAt("t")).x;
    act(() => {
      ev("keydown", {});
      ev("keydown", { repeat: true });
      ev("keydown", { repeat: true });
      ev("keyup", {});
    });
    expect(screenOf(tokenAt("t")).x - x0).toBeCloseTo(-3, 3);
    expect(undoSteps()).toBe(3);
    expect(useAppStore.getState().boardGestureBase).toBeNull();
  });

  it("is ignored while typing in a field, and when focus is on a button", async () => {
    const user = userEvent.setup();
    const { getByLabelText, getByText } = render(<Host />);
    addItems(token("t", 5000, -5000));
    act(() => select("t"));
    await user.click(getByLabelText("field"));
    await user.keyboard("{Delete}{ArrowLeft}{Control>}a{/Control}");
    expect(items()).toHaveLength(1);
    expect(tokenAt("t")).toMatchObject({ x: 5000, y: -5000 });
    await user.click(getByText("btn"));
    await user.keyboard("{Delete}");
    expect(items()).toHaveLength(1);
  });

  it("leaves the arrows alone when nothing is selected, so they can pan the map", async () => {
    const user = userEvent.setup();
    render(<Host />);
    addItems(token("t", 5000, -5000));
    let reached = false;
    const onKey = () => (reached = true);
    window.addEventListener("keydown", onKey);
    await user.keyboard("{ArrowLeft}");
    window.removeEventListener("keydown", onKey);
    expect(reached).toBe(true);
  });

  it("handled keys do not reach the map's own handlers (arrows nudge instead of panning)", async () => {
    const user = userEvent.setup();
    render(<Host />);
    addItems(token("t", 5000, -5000));
    act(() => select("t"));
    let reached = false;
    const onKey = () => (reached = true);
    window.addEventListener("keydown", onKey);
    await user.keyboard("{ArrowLeft}");
    window.removeEventListener("keydown", onKey);
    expect(reached).toBe(false);
  });
});
