import type { StateCreator } from "zustand";
import type { BoardDoc } from "@/contract/board-doc";
import { getMapByName, listMaps, type MapInfo } from "@/maps";
import { emptyBoardHistory, pushBoardHistory } from "./boardEditSlice";
import type { AppState } from "./index";

export type BoardOrientation = BoardDoc["orientation"];

export interface BoardSlice {
  /** The board being edited. Starts as an empty board for the default map; null only if something clears it. */
  board: BoardDoc | null;
  replaceBoard: (board: BoardDoc | null) => void;
  /** Point the board at another map. Items are in the old map's game coordinates: keep or clear them (default keep). */
  setBoardMap: (map: Pick<MapInfo, "id" | "name">, options?: { clearItems?: boolean }) => void;
  setBoardOrientation: (orientation: BoardOrientation) => void;
  /**
   * Name the match the board's pins refer to (null clears it). Board metadata, not an item edit: it adds no undo step.
   * The ref is an id and a source kind only; a board never copies match data.
   */
  setBoardMatchRef: (ref: BoardDoc["match_ref"]) => void;
  clearBoardItems: () => void;
}

function newBoardId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `board-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The map a new session starts on: Ascent (the sample match's map), else the first map of the catalog. */
export function defaultMap(): Pick<MapInfo, "id" | "name"> {
  return getMapByName("Ascent") ?? listMaps()[0] ?? { id: "", name: "Unknown map" };
}

/** A new empty, schema-valid board for a map. Positions in it are game coordinates of that map. */
export function createEmptyBoard(
  map: Pick<MapInfo, "id" | "name">,
  orientation: BoardOrientation = "attack",
): BoardDoc {
  const now = new Date().toISOString();
  return {
    schema_version: "0.1.0",
    id: newBoardId(),
    name: "Untitled board",
    map: { id: map.id === "" ? null : map.id, name: map.name },
    orientation,
    created_at: now,
    updated_at: now,
    match_ref: null,
    items: [],
  };
}

const touched = (board: BoardDoc): BoardDoc => ({ ...board, updated_at: new Date().toISOString() });

export const createBoardSlice: StateCreator<AppState, [], [], BoardSlice> = (set) => ({
  board: createEmptyBoard(defaultMap()),
  // A different board: its undo history and selection do not carry over.
  replaceBoard: (board) => set({ board, ...emptyBoardHistory() }),
  setBoardMap: (map, options) =>
    set((state) => {
      if (!state.board) return state;
      const clearItems = options?.clearItems ?? false;
      const cleared = clearItems && state.board.items.length > 0;
      return {
        ...(cleared
          ? {
              ...pushBoardHistory(state.boardPast, state.board.items),
              boardGestureBase: null,
              selectedItemIds: [],
            }
          : {}),
        board: touched({
          ...state.board,
          map: { id: map.id === "" ? null : map.id, name: map.name },
          items: clearItems ? [] : state.board.items,
        }),
      };
    }),
  setBoardOrientation: (orientation) =>
    set((state) =>
      !state.board || state.board.orientation === orientation
        ? state
        : { board: touched({ ...state.board, orientation }) },
    ),
  setBoardMatchRef: (ref) =>
    set((state) => {
      const current = state.board?.match_ref ?? null;
      const same = current?.match_id === ref?.match_id && current?.source_kind === ref?.source_kind;
      return !state.board || same ? state : { board: touched({ ...state.board, match_ref: ref }) };
    }),
  clearBoardItems: () =>
    set((state) =>
      !state.board || state.board.items.length === 0
        ? state
        : {
            board: touched({ ...state.board, items: [] }),
            ...pushBoardHistory(state.boardPast, state.board.items),
            boardGestureBase: null,
            selectedItemIds: [],
          },
    ),
});
