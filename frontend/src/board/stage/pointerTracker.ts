import type { GamePoint } from "@/maps";
import type { Point } from "./viewMath";

export interface TrackedPointer {
  game: GamePoint;
  screen: Point;
}

type Listener = (pointer: TrackedPointer | null) => void;

let current: TrackedPointer | null = null;
const listeners = new Set<Listener>();

/** Where the pointer is over the board (game and screen coordinates), for the debug readout. Not part of the store. */
export const pointerTracker = {
  get: (): TrackedPointer | null => current,
  set(next: TrackedPointer | null): void {
    current = next;
    listeners.forEach((listener) => listener(next));
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
