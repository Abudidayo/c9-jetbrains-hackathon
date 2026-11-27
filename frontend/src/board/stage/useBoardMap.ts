import { useEffect } from "react";
import { getMapById, getMapByName, getOrientation, type MapInfo, type Side } from "@/maps";
import type { BoardDoc } from "@/contract/board-doc";
import { useAppStore } from "@/store";
import { createEmptyBoard, defaultMap } from "@/store/boardSlice";

/** The catalog map a board points at: by id, else by name. `undefined` for a map this build does not know. */
export function resolveBoardMap(board: Pick<BoardDoc, "map"> | null): MapInfo | undefined {
  if (!board) return undefined;
  return (board.map.id ? getMapById(board.map.id) : undefined) ?? getMapByName(board.map.name);
}

export function sideOf(orientation: BoardDoc["orientation"]): Side {
  return orientation === "attack" ? "attacker" : "defender";
}

/** The view rotation for a map seen from a side (0 when the map has no spawn callouts to orient by). */
export function viewRotation(map: MapInfo, orientation: BoardDoc["orientation"]) {
  return getOrientation(map, sideOf(orientation)).rotation;
}

/** The map of the board in the store, undefined when the board is missing or its map is not in the catalog. */
export function useBoardMap(): MapInfo | undefined {
  return useAppStore((state) => resolveBoardMap(state.board));
}

/**
 * Keeps a current board alive and lets a loaded match choose the map:
 *  - there is always a board (an empty one for the default map is created if it was cleared);
 *  - when a match is loaded and the board is still empty, the board moves to the match's map. A board that already
 *    has items is left alone: the map picker is how the user changes it, with a confirmation.
 */
export function useBoardBootstrap(): void {
  const board = useAppStore((state) => state.board);
  const match = useAppStore((state) => state.match);

  useEffect(() => {
    if (!board) useAppStore.getState().replaceBoard(createEmptyBoard(defaultMap()));
  }, [board]);

  useEffect(() => {
    if (!match) return;
    const { id, name } = match.match.map;
    const map = (id ? getMapById(id) : undefined) ?? getMapByName(name);
    const { board: current, setBoardMap } = useAppStore.getState();
    if (!map || !current || current.map.id === map.id) return;
    // Only a board nobody has touched follows the match: one with items, a name or any edit keeps its own map.
    const untouched =
      current.items.length === 0 &&
      current.name === "Untitled board" &&
      current.created_at === current.updated_at;
    if (!untouched) return;
    setBoardMap(map);
  }, [match]);
}
