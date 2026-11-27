import type { StateCreator } from "zustand";
import type { MatchTimeline } from "@/contract/match-timeline";
import type { AppState } from "./index";

export type MatchStatus = "idle" | "loading" | "ready" | "error";

export interface MatchSlice {
  /** The loaded MatchTimeline; null until a match is loaded. */
  match: MatchTimeline | null;
  matchStatus: MatchStatus;
  /** Human-readable reasons the last load failed; empty unless `matchStatus` is "error". */
  matchErrors: string[];
  startMatchLoad: () => void;
  setMatch: (match: MatchTimeline) => void;
  failMatchLoad: (errors: string[]) => void;
  clearMatch: () => void;
}

export const createMatchSlice: StateCreator<AppState, [], [], MatchSlice> = (set) => ({
  match: null,
  matchStatus: "idle",
  matchErrors: [],
  startMatchLoad: () => set({ matchStatus: "loading", matchErrors: [] }),
  setMatch: (match) => set({ match, matchStatus: "ready", matchErrors: [] }),
  failMatchLoad: (errors) => set({ match: null, matchStatus: "error", matchErrors: errors }),
  clearMatch: () => set({ match: null, matchStatus: "idle", matchErrors: [] }),
});
