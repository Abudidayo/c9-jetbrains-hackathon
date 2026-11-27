import { create } from "zustand";
import type { Token } from "@/contract/board-doc";
import { sameItem, type PlaceableItem } from "./paletteModel";

/** State of the token palette. Lives here, not in the app store: nothing outside this folder needs it. */
interface PaletteState {
  query: string;
  /** Side given to newly placed tokens. */
  side: Token["side"];
  /** The agent whose abilities the palette shows (by name). */
  agent: string | null;
  /** The item the next click on the map places. Stays armed until Escape. */
  armed: PlaceableItem | null;
  setQuery: (query: string) => void;
  setSide: (side: Token["side"]) => void;
  chooseAgent: (agent: string | null) => void;
  /** Arm an item; arming the armed item again disarms it. */
  toggleArmed: (item: PlaceableItem) => void;
  arm: (item: PlaceableItem | null) => void;
}

export const usePaletteStore = create<PaletteState>()((set) => ({
  query: "",
  side: "attack",
  agent: null,
  armed: null,
  setQuery: (query) => set({ query }),
  setSide: (side) => set({ side }),
  chooseAgent: (agent) => set({ agent }),
  toggleArmed: (item) => set((s) => ({ armed: sameItem(s.armed, item) ? null : item, agent: item.agent })),
  arm: (armed) => set(armed ? { armed, agent: armed.agent } : { armed }),
}));

export const TOKEN_TOOL_ID = "tokens";
