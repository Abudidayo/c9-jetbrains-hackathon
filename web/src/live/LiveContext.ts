import { createContext, useContext, useSyncExternalStore } from "react";
import type { LiveRoom } from "./room";

/** The live room of the shared game on screen, or null when the game is the coach's alone. */
export const LiveContext = createContext<LiveRoom | null>(null);

export const useLiveRoom = () => useContext(LiveContext);

const still = () => () => {};
const none = () => 0;

/** Draws again when one part of the room changes: its people, cursors, sketches or take control. */
export function useLiveTopic(room: LiveRoom | null, topic: Parameters<LiveRoom["subscribe"]>[0]) {
  return useSyncExternalStore(
    room ? (listener) => room.subscribe(topic, listener) : still,
    room ? () => room.version(topic) : none,
    none,
  );
}
