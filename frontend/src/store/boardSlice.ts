import type { StateCreator } from "zustand";
import type { BoardDoc } from "@/contract/board-doc";
import type { AppState } from "./index";

export interface BoardSlice {
  /** The board being edited; null until one is created or loaded. */
  board: BoardDoc | null;
  replaceBoard: (board: BoardDoc | null) => void;
}

export const createBoardSlice: StateCreator<AppState, [], [], BoardSlice> = (set) => ({
  board: null,
  replaceBoard: (board) => set({ board }),
});
