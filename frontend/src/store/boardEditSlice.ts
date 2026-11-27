import type { StateCreator } from "zustand";
import type { BoardDoc } from "@/contract/board-doc";
import type { AppState } from "./index";

export type BoardItem = BoardDoc["items"][number];

/** How many undo steps are kept. */
export const BOARD_HISTORY_LIMIT = 200;

/**
 * Every change to the items of the current board goes through this slice, so undo and redo cover tokens, drawings and
 * notes alike. Feature tickets call these actions and never write `board.items` themselves.
 *
 * History holds whole `items` arrays. Items are treated as immutable: an edit returns new objects for what changed and
 * reuses the rest, so a snapshot costs one array.
 */
export interface BoardEditSlice {
  boardPast: BoardItem[][];
  boardFuture: BoardItem[][];
  /** Items as they were when the running gesture began; null when no gesture is running. */
  boardGestureBase: BoardItem[] | null;
  /** Ids of the selected items, in selection order. Shared by every tool. */
  selectedItemIds: string[];

  /**
   * Apply one edit as one undo step. Return the same array to signal "nothing changed": no history entry is written.
   * During a gesture the edit is applied but the undo step is written once, by `endBoardGesture`.
   */
  editBoardItems: (recipe: (items: readonly BoardItem[]) => readonly BoardItem[]) => void;
  addBoardItems: (items: readonly BoardItem[]) => void;
  /** Replace one item by the result of `update`. Unknown ids are ignored. */
  updateBoardItem: (id: string, update: (item: BoardItem) => BoardItem) => void;
  removeBoardItems: (ids: readonly string[]) => void;

  /** Start a drag or stroke: the many edits until `endBoardGesture` become one undo step. */
  beginBoardGesture: () => void;
  endBoardGesture: () => void;
  /** Abandon the gesture and put the items back as they were when it began. */
  cancelBoardGesture: () => void;

  undoBoard: () => void;
  redoBoard: () => void;

  setSelectedItems: (ids: readonly string[]) => void;
}

const stamp = (board: BoardDoc, items: readonly BoardItem[]): BoardDoc => ({
  ...board,
  items: items as BoardItem[],
  updated_at: new Date().toISOString(),
});

/** History fields after a committed change away from `before`. Exported for the board slice's own item changes. */
export function pushBoardHistory(past: BoardItem[][], before: BoardItem[]) {
  return { boardPast: [...past, before].slice(-BOARD_HISTORY_LIMIT), boardFuture: [] as BoardItem[][] };
}

/** The reset every "a different board is now loaded" action applies. */
export const emptyBoardHistory = () => ({
  boardPast: [] as BoardItem[][],
  boardFuture: [] as BoardItem[][],
  boardGestureBase: null,
  selectedItemIds: [] as string[],
});

const keepExisting = (selected: string[], items: readonly BoardItem[]): string[] => {
  const ids = new Set(items.map((item) => item.id));
  const kept = selected.filter((id) => ids.has(id));
  return kept.length === selected.length ? selected : kept;
};

export const createBoardEditSlice: StateCreator<AppState, [], [], BoardEditSlice> = (set, get) => ({
  ...emptyBoardHistory(),

  editBoardItems: (recipe) =>
    set((state) => {
      if (!state.board) return state;
      const before = state.board.items;
      const after = recipe(before);
      if (after === before) return state;
      return {
        board: stamp(state.board, after),
        selectedItemIds: keepExisting(state.selectedItemIds, after),
        ...(state.boardGestureBase ? {} : pushBoardHistory(state.boardPast, before)),
      };
    }),

  addBoardItems: (items) => {
    if (items.length > 0) get().editBoardItems((current) => [...current, ...items]);
  },

  updateBoardItem: (id, update) =>
    get().editBoardItems((current) => {
      const index = current.findIndex((item) => item.id === id);
      if (index === -1) return current;
      const next = update(current[index]!);
      if (next === current[index]) return current;
      const copy = [...current];
      copy[index] = next;
      return copy;
    }),

  removeBoardItems: (ids) => {
    const gone = new Set(ids);
    get().editBoardItems((current) => {
      const kept = current.filter((item) => !gone.has(item.id));
      return kept.length === current.length ? current : kept;
    });
  },

  beginBoardGesture: () =>
    set((state) =>
      state.board && !state.boardGestureBase ? { boardGestureBase: state.board.items } : state,
    ),

  endBoardGesture: () =>
    set((state) => {
      const base = state.boardGestureBase;
      if (!base) return state;
      const changed = state.board !== null && state.board.items !== base;
      return { boardGestureBase: null, ...(changed ? pushBoardHistory(state.boardPast, base) : {}) };
    }),

  cancelBoardGesture: () =>
    set((state) => {
      const base = state.boardGestureBase;
      if (!base) return state;
      if (!state.board || state.board.items === base) return { boardGestureBase: null };
      return {
        boardGestureBase: null,
        board: stamp(state.board, base),
        selectedItemIds: keepExisting(state.selectedItemIds, base),
      };
    }),

  undoBoard: () =>
    set((state) => {
      if (!state.board || state.boardGestureBase || state.boardPast.length === 0) return state;
      const previous = state.boardPast[state.boardPast.length - 1]!;
      return {
        board: stamp(state.board, previous),
        boardPast: state.boardPast.slice(0, -1),
        boardFuture: [...state.boardFuture, state.board.items],
        selectedItemIds: keepExisting(state.selectedItemIds, previous),
      };
    }),

  redoBoard: () =>
    set((state) => {
      if (!state.board || state.boardGestureBase || state.boardFuture.length === 0) return state;
      const next = state.boardFuture[state.boardFuture.length - 1]!;
      return {
        board: stamp(state.board, next),
        boardFuture: state.boardFuture.slice(0, -1),
        boardPast: [...state.boardPast, state.board.items],
        selectedItemIds: keepExisting(state.selectedItemIds, next),
      };
    }),

  setSelectedItems: (ids) =>
    set((state) => {
      const next = keepExisting([...new Set(ids)], state.board?.items ?? []);
      const same =
        next.length === state.selectedItemIds.length &&
        next.every((id, i) => id === state.selectedItemIds[i]);
      return same ? state : { selectedItemIds: next };
    }),
});
