import { createContext, useContext, useMemo } from "react";
import { reviewCopy, type WorkCopy } from "../api/client";
import type { components } from "../api/schema";

export type Room = components["schemas"]["Room"];

/** The shared game the page is in, and what the signed-in person may do in it (docs/LIVE_SHARING.md). */
export interface RoomState {
  /** Null while the game is the coach's alone. */
  room: Room | null;
  /** False only for someone invited with Can view. */
  canEdit: boolean;
  /** Called when the room changes: shared just now, people changed, or null once the person is no longer in it. */
  setRoom: (room: Room | null) => void;
}

/** A game nobody shared: everything the coach does stays as it is without sharing. */
export const alone: RoomState = { room: null, canEdit: true, setRoom: () => {} };

export const RoomContext = createContext<RoomState>(alone);
export const useRoom = () => useContext(RoomContext);

/**
 * Which copy of the game's work the review shows: the person's own, also while they share it, or someone else's shared
 * game (`room`). Without a shared game around it the review shows the person's own.
 */
export const CopyContext = createContext<string | null>(null);

/** The copy of a game's work the review reads and saves, for as long as it is open. */
export function useWorkCopy(gameId: string): WorkCopy {
  const room = useContext(CopyContext);
  return useMemo(() => reviewCopy(gameId, room), [gameId, room]);
}
