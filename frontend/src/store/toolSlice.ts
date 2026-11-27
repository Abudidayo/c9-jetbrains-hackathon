import type { StateCreator } from "zustand";
import type { AppState } from "./index";

export interface ToolSlice {
  /** Id of the active tool in the tool rail (see `src/shell/ToolRail/toolRegistry.ts`); null = none. */
  activeToolId: string | null;
  setActiveTool: (id: string | null) => void;
}

export const createToolSlice: StateCreator<AppState, [], [], ToolSlice> = (set) => ({
  activeToolId: null,
  setActiveTool: (id) => set({ activeToolId: id }),
});
