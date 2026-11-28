import { create } from "zustand";

/** What the notes feature remembers besides the board: UI state only, never saved with a board. */
interface NotesUiState {
  /** While on, every item created is pinned to the moment on screen. Off by default and never switched on by itself. */
  pinNewItems: boolean;
  setPinNewItems: (on: boolean) => void;
  /** The result of the last "copy this moment". The panel keeps showing it; the moment bar shows it for a while. */
  copyReport: { id: number; text: string } | null;
  setCopyReport: (text: string | null) => void;
}

export const useNotesStore = create<NotesUiState>()((set) => ({
  pinNewItems: false,
  setPinNewItems: (pinNewItems) => set({ pinNewItems }),
  copyReport: null,
  setCopyReport: (text) =>
    set((state) => ({ copyReport: text === null ? null : { id: (state.copyReport?.id ?? 0) + 1, text } })),
}));
