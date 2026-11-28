import { useEffect } from "react";
import { restoreMatchOnStart } from "./importFlow";

/**
 * Reopens the last opened match on start (else the sample). Mount it in the app shell: effects run children first, so
 * it starts its load before the app's own sample loader, which then finds a load in progress and does nothing.
 */
export function useRestoreMatchOnStart(): void {
  useEffect(() => {
    void restoreMatchOnStart();
  }, []);
}
