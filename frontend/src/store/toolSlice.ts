import type { StateCreator } from "zustand";
import type { AppState } from "./index";

/** The tool that is active at start and that the stage falls back to when none is selected ("Select / pan"). */
export const DEFAULT_TOOL_ID = "select";

export interface ToolSlice {
  /** Id of the active tool in the tool rail (see `src/shell/ToolRail/toolRegistry.ts`); null = the default tool. */
  activeToolId: string | null;
  setActiveTool: (id: string | null) => void;
}

export const createToolSlice: StateCreator<AppState, [], [], ToolSlice> = (set) => ({
  activeToolId: DEFAULT_TOOL_ID,
  setActiveTool: (id) => set({ activeToolId: id }),
});
