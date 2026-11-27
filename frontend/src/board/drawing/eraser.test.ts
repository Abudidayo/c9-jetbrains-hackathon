import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "@/store";
import eraserTool from "./eraser.tool";
import {
  addItems,
  drawing,
  items,
  note,
  pointerAt,
  resetBoard,
  screenOf,
  token,
  undoSteps,
} from "./testUtils";

beforeEach(() => resetBoard(0));

const down = (at: { x: number; y: number }) => eraserTool.onPointerDown?.(pointerAt(at));
const move = (at: { x: number; y: number }) => eraserTool.onPointerMove?.(pointerAt(at));
const up = (at: { x: number; y: number }) => eraserTool.onPointerUp?.(pointerAt(at, { buttons: 0 }));

describe("the eraser", () => {
  it("has the E shortcut and does not pan", () => {
    expect(eraserTool.shortcut).toBe("e");
    expect(eraserTool.allowsPan).toBeFalsy();
  });

  it("a click removes the topmost item under the pointer, of any kind", () => {
    addItems(
      drawing("under", "line", [5000, -5000, 7000, -5000]),
      drawing("over", "line", [5000, -5000, 7000, -5000]),
    );
    const at = screenOf({ x: 6000, y: -5000 });
    down(at);
    up(at);
    expect(items().map((item) => item.id)).toEqual(["under"]);
    expect(undoSteps()).toBe(1);
  });

  it("removes a note and a token by clicking them", () => {
    addItems(note("n", 5000, -5000, "Hold"), token("t", 9000, -9000));
    const noteAt = screenOf({ x: 5000, y: -5000 });
    down({ x: noteAt.x + 12, y: noteAt.y + 8 });
    up({ x: noteAt.x + 12, y: noteAt.y + 8 });
    expect(items().map((item) => item.id)).toEqual(["t"]);
    const tokenAt = screenOf({ x: 9000, y: -9000 });
    down(tokenAt);
    up(tokenAt);
    expect(items()).toHaveLength(0);
  });

  it("dragging across items removes each one, in a single undo step", () => {
    addItems(
      drawing("a", "line", [5000, -4000, 5000, -3000]),
      drawing("b", "line", [6000, -4000, 6000, -3000]),
      drawing("c", "line", [7000, -4000, 7000, -3000]),
      drawing("far", "line", [12000, -4000, 12000, -3000]),
    );
    const from = screenOf({ x: 4500, y: -3500 });
    const to = screenOf({ x: 7500, y: -3500 });
    down(from);
    // One big jump: items between the two positions are still hit.
    move(to);
    up(to);
    expect(items().map((item) => item.id)).toEqual(["far"]);
    expect(undoSteps()).toBe(1);
    useAppStore.getState().undoBoard();
    expect(items()).toHaveLength(4);
  });

  it("leaves no undo step when nothing was under the pointer", () => {
    addItems(drawing("a", "line", [5000, -4000, 5000, -3000]));
    down({ x: 5, y: 5 });
    move({ x: 50, y: 50 });
    up({ x: 50, y: 50 });
    expect(items()).toHaveLength(1);
    expect(undoSteps()).toBe(0);
  });

  it("Escape and a cancelled press bring the erased items back", () => {
    addItems(
      drawing("a", "line", [5000, -4000, 5000, -3000]),
      drawing("b", "line", [6000, -4000, 6000, -3000]),
    );
    down(screenOf({ x: 5000, y: -3500 }));
    expect(items()).toHaveLength(1);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(items()).toHaveLength(2);

    down(screenOf({ x: 6000, y: -3500 }));
    expect(items()).toHaveLength(1);
    eraserTool.onPointerCancel?.(pointerAt({ x: 0, y: 0 }, { buttons: 0 }));
    expect(items()).toHaveLength(2);
    expect(undoSteps()).toBe(0);
    expect(useAppStore.getState().boardGestureBase).toBeNull();
  });

  it("erased items leave the selection", () => {
    addItems(token("t", 5000, -5000));
    useAppStore.getState().setSelectedItems(["t"]);
    const at = screenOf({ x: 5000, y: -5000 });
    down(at);
    up(at);
    expect(useAppStore.getState().selectedItemIds).toEqual([]);
  });
});
