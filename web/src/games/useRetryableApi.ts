import { useCallback, useMemo, useState } from "react";
import { useApi } from "../api/useApi";

export function useRetryableApi<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0);
  // A retry gets a new request and abort signal with the same choices.
  const request = useMemo(() => ({ load, attempt }), [load, attempt]);
  const run = useCallback((signal: AbortSignal) => request.load(signal), [request]);
  return { ...useApi(run), retry: () => setAttempt((last) => last + 1) };
}
