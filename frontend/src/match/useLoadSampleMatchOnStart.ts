import { useEffect } from "react";
import { useAppStore } from "@/store";
import { loadSampleMatch } from "./sampleMatch";

/** Loads the synthetic sample match once when the app starts (a no-op if something already started a load). */
export function useLoadSampleMatchOnStart(): void {
  useEffect(() => {
    if (useAppStore.getState().matchStatus === "idle") void loadSampleMatch();
  }, []);
}
