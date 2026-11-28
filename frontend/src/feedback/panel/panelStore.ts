import { create } from "zustand";
import type { Side } from "../types";
import { useAppStore } from "@/store";
import type { PanelKind } from "./kinds";

export interface FeedbackFilters {
  teamId: string | null;
  side: Side | null;
  kind: PanelKind | null;
}

/** The moment chip the user last used. It counts as current only while playback is still at that moment. */
export interface CurrentMoment {
  observationId: string;
  roundIndex: number;
  eventIndex: number;
}

interface PanelUiState {
  /** The observation shown on the map. One at a time. */
  selectedId: string | null;
  currentMoment: CurrentMoment | null;
  filters: FeedbackFilters;
  select: (id: string | null) => void;
  setCurrentMoment: (moment: CurrentMoment | null) => void;
  setFilter: <K extends keyof FeedbackFilters>(key: K, value: FeedbackFilters[K]) => void;
  clearFilters: () => void;
}

const NO_FILTERS: FeedbackFilters = { teamId: null, side: null, kind: null };

/**
 * What the feedback panel remembers while the app runs: the selected observation and the filters. The panel stays
 * mounted when the user opens the Notes tab, and this store would also outlive it. Everything resets when another
 * match is loaded, because ids and teams belong to one match.
 */
export const useFeedbackUi = create<PanelUiState>()((set) => ({
  selectedId: null,
  currentMoment: null,
  filters: NO_FILTERS,
  select: (selectedId) => set((s) => (s.selectedId === selectedId ? s : { selectedId })),
  setCurrentMoment: (currentMoment) => set({ currentMoment }),
  setFilter: (key, value) => set((s) => ({ filters: { ...s.filters, [key]: value } })),
  clearFilters: () => set({ filters: NO_FILTERS }),
}));

export function resetFeedbackUi(): void {
  useFeedbackUi.setState({ selectedId: null, currentMoment: null, filters: NO_FILTERS });
}

useAppStore.subscribe((state, previous) => {
  if (state.match !== previous.match) resetFeedbackUi();
});
