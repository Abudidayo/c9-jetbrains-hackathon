import { create } from "zustand";
import type { ImportErrorCode } from "./types";
import type { AskReason } from "./boardPolicy";
import type { StorageProblem, StoredMatchSummary } from "./storage/matchStorage";

export interface BoardQuestion {
  reason: AskReason;
  boardName: string;
  boardMapName: string;
  itemCount: number;
  matchMapName: string;
  /** "Team Alpha vs Team Beta" */
  matchLabel: string;
}

export type ImportPhase =
  | { kind: "idle" }
  | { kind: "running"; what: string; stage: string; fraction: number | null }
  | { kind: "choosing"; question: BoardQuestion }
  | {
      kind: "error";
      fileName: string;
      code: ImportErrorCode;
      message: string;
      details: readonly string[];
      /** The file again would not help (it is wrong, not unreadable). */
      retryable: boolean;
    }
  | {
      kind: "success";
      summary: StoredMatchSummary;
      /** False when the browser would not keep it: it is open for this visit only. */
      persisted: boolean;
      replaced: boolean;
      unnamedPlayers: boolean;
    };

interface ImportUiState {
  open: boolean;
  phase: ImportPhase;
  /** Null until the first read of the library. */
  library: StoredMatchSummary[] | null;
  storageProblem: StorageProblem | null;
  /** One calm line about the last library action ("Removed ...", "... could not be opened"). */
  libraryNotice: { tone: "info" | "error"; message: string } | null;
  set: (patch: Partial<Omit<ImportUiState, "set">>) => void;
}

/** UI state of the import dialog. The match and the board themselves live in `useAppStore`. */
export const useImportStore = create<ImportUiState>()((set) => ({
  open: false,
  phase: { kind: "idle" },
  library: null,
  storageProblem: null,
  libraryNotice: null,
  set: (patch) => set(patch),
}));

export const isBusy = (phase: ImportPhase): boolean => phase.kind === "running" || phase.kind === "choosing";
