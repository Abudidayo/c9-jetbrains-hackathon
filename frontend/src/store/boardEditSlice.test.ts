import { beforeEach, describe, expect, it } from "vitest";
import boardSample from "@fixtures/board-doc.sample.json";
import type { BoardDoc } from "@/contract/board-doc";
import { validateBoardDoc } from "@/contract/validate";
import { BOARD_HISTORY_LIMIT, type BoardItem } from "./boardEditSlice";
import { useAppStore } from "./index";

const sample = boardSample as unknown as BoardDoc;
const [token, abilityToken, arrow] = sample.items as [BoardItem, BoardItem, BoardItem];
const state = () => useAppStore.getState();
const ids = () => state().board!.items.map((item) => item.id);
const moved = (item: BoardItem, x: number): BoardItem => (item.kind === "token" ? { ...item, x } : item);

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
});

describe("editing items", () => {
  it("adds, updates and removes, and keeps the board valid", () => {
    state().addBoardItems([token, arrow]);
    state().updateBoardItem(token.id, (item) => moved(item, 123));
    expect(state().board!.items[0]).toMatchObject({ id: token.id, x: 123 });
    state().removeBoardItems([arrow.id]);
    expect(ids()).toEqual([token.id]);
    expect(validateBoardDoc(state().board)).toMatchObject({ ok: true });
  });

  it("writes no undo step when nothing changed", () => {
    state().addBoardItems([]);
    state().updateBoardItem("missing", (item) => moved(item, 1));
    state().removeBoardItems(["missing"]);
    state().editBoardItems((items) => items);
    expect(state().boardPast).toEqual([]);
  });

  it("reuses untouched items so snapshots stay cheap", () => {
    state().addBoardItems([token, arrow]);
    const before = state().board!.items;
    state().updateBoardItem(token.id, (item) => moved(item, 5));
    expect(state().board!.items[1]).toBe(before[1]);
  });
});

describe("undo and redo", () => {
  it("steps back and forward across mixed token and drawing edits", () => {
    state().addBoardItems([token]);
    state().addBoardItems([arrow]);
    state().updateBoardItem(token.id, (item) => moved(item, 9));
    state().removeBoardItems([arrow.id]);

    state().undoBoard();
    expect(ids()).toEqual([token.id, arrow.id]);
    state().undoBoard();
    expect(state().board!.items[0]).toMatchObject({ x: (token as { x: number }).x });
    state().undoBoard();
    state().undoBoard();
    expect(ids()).toEqual([]);
    state().undoBoard(); // nothing left: a no-op
    expect(ids()).toEqual([]);

    state().redoBoard();
    state().redoBoard();
    state().redoBoard();
    state().redoBoard();
    expect(ids()).toEqual([token.id]);
    expect(state().board!.items[0]).toMatchObject({ x: 9 });
    expect(state().boardFuture).toEqual([]);
  });

  it("drops the redo branch on a new edit", () => {
    state().addBoardItems([token]);
    state().undoBoard();
    state().addBoardItems([arrow]);
    state().redoBoard();
    expect(ids()).toEqual([arrow.id]);
  });

  it("caps the history", () => {
    for (let i = 0; i < BOARD_HISTORY_LIMIT + 20; i += 1) state().addBoardItems([{ ...token, id: `t${i}` }]);
    expect(state().boardPast).toHaveLength(BOARD_HISTORY_LIMIT);
  });

  it("covers clearing the board, and resets when another board is loaded", () => {
    state().addBoardItems([token, arrow]);
    state().clearBoardItems();
    expect(ids()).toEqual([]);
    state().undoBoard();
    expect(ids()).toEqual([token.id, arrow.id]);

    state().replaceBoard(sample);
    expect(state()).toMatchObject({ boardPast: [], boardFuture: [], selectedItemIds: [] });
  });
});

describe("gestures", () => {
  it("turns a whole drag into one undo step", () => {
    state().addBoardItems([token]);
    state().beginBoardGesture();
    for (const x of [1, 2, 3]) state().updateBoardItem(token.id, (item) => moved(item, x));
    state().endBoardGesture();
    expect(state().boardPast).toHaveLength(2);
    state().undoBoard();
    expect(state().board!.items[0]).toMatchObject({ x: (token as { x: number }).x });
  });

  it("writes nothing for a gesture that changed nothing", () => {
    state().addBoardItems([token]);
    state().beginBoardGesture();
    state().endBoardGesture();
    expect(state().boardPast).toHaveLength(1);
  });

  it("restores the items when cancelled, and blocks undo while running", () => {
    state().addBoardItems([token]);
    state().beginBoardGesture();
    state().updateBoardItem(token.id, (item) => moved(item, 77));
    state().undoBoard();
    expect(state().board!.items[0]).toMatchObject({ x: 77 });
    state().cancelBoardGesture();
    expect(state().board!.items[0]).toBe(token);
    expect(state().boardPast).toHaveLength(1);
    expect(state().boardGestureBase).toBeNull();
  });
});

describe("selection", () => {
  it("keeps only ids that exist, without duplicates", () => {
    state().addBoardItems([token, abilityToken]);
    state().setSelectedItems([token.id, "ghost", token.id, abilityToken.id]);
    expect(state().selectedItemIds).toEqual([token.id, abilityToken.id]);
  });

  it("follows removal and undo", () => {
    state().addBoardItems([token, abilityToken]);
    state().setSelectedItems([token.id, abilityToken.id]);
    state().removeBoardItems([token.id]);
    expect(state().selectedItemIds).toEqual([abilityToken.id]);
    state().undoBoard();
    state().undoBoard();
    expect(state().selectedItemIds).toEqual([]);
  });
});
