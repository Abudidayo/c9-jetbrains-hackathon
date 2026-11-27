import { create } from "zustand";
import { createBoardEditSlice, type BoardEditSlice } from "./boardEditSlice";
import { createBoardSlice, type BoardSlice } from "./boardSlice";
import { createMatchSlice, type MatchSlice } from "./matchSlice";
import { createPlaybackSlice, type PlaybackSlice } from "./playbackSlice";
import { createToolSlice, type ToolSlice } from "./toolSlice";
import { createViewSlice, type ViewSlice } from "./viewSlice";

/**
 * One store, one file per slice. A ticket that needs new state adds fields to its own slice file; a brand-new slice
 * is a new file plus one line here and in `AppState`.
 */
export type AppState = MatchSlice & BoardSlice & BoardEditSlice & PlaybackSlice & ToolSlice & ViewSlice;

export const useAppStore = create<AppState>()((...args) => ({
  ...createMatchSlice(...args),
  ...createBoardSlice(...args),
  ...createBoardEditSlice(...args),
  ...createPlaybackSlice(...args),
  ...createToolSlice(...args),
  ...createViewSlice(...args),
}));
