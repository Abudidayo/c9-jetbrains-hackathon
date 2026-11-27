import { useEffect } from "react";
import { getBoardPersistence } from "./persistence";

/** Reopens the last board on start and autosaves the current one. Mount once, in the app shell. */
export function useBoardPersistence(): void {
  useEffect(() => getBoardPersistence().start(), []);
}
