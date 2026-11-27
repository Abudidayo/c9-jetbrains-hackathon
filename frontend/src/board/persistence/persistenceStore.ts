import { create } from "zustand";
import type { BoardSummary, StorageProblem } from "./boardStorage";

/** "idle": nothing to save (an untouched empty board). */
export type SaveStatus = "idle" | "saving" | "saved" | "not-saved";

export interface Notice {
  /** Changes with every notice, so an identical message shown twice still re-announces and restarts its timer. */
  id: number;
  tone: "info" | "error";
  message: string;
}

/** UI-facing state of the persistence layer. The boards themselves live in `useAppStore`; this is only about saving. */
interface PersistenceState {
  saveStatus: SaveStatus;
  /** Why saving to the browser is not working; set exactly when `saveStatus` is "not-saved". */
  problem: StorageProblem | null;
  notice: Notice | null;
  setSaveStatus: (status: Exclude<SaveStatus, "not-saved">) => void;
  setNotSaved: (problem: StorageProblem) => void;
  showNotice: (tone: Notice["tone"], message: string) => void;
  dismissNotice: () => void;
}

let noticeCounter = 0;

export const usePersistenceStore = create<PersistenceState>()((set) => ({
  saveStatus: "idle",
  problem: null,
  notice: null,
  setSaveStatus: (saveStatus) => set({ saveStatus, problem: null }),
  setNotSaved: (problem) => set({ saveStatus: "not-saved", problem }),
  showNotice: (tone, message) => set({ notice: { id: ++noticeCounter, tone, message } }),
  dismissNotice: () => set({ notice: null }),
}));

export type { BoardSummary };
