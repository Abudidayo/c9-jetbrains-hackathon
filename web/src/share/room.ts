import { createContext, useContext } from "react";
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
