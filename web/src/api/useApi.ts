import { useEffect, useMemo, useState } from "react";

export type ApiResult<T> =
  | { loading: true; error: null; data: null }
  | { loading: false; error: Error; data: null }
  | { loading: false; error: null; data: T };

// Pass a stable function, or memoize a function that captures request arguments with useCallback.
export function useApi<T>(load: (signal: AbortSignal) => Promise<T>): ApiResult<T> {
  const request = useMemo(() => ({ load }), [load]);
  const [settled, setSettled] = useState<{ request: typeof request; result: ApiResult<T> }>();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function run() {
      let result: ApiResult<T>;
      try {
        const data = await request.load(signal);
        result = { loading: false, error: null, data };
      } catch (cause) {
        const error = cause instanceof Error ? cause : new Error("The match data could not be loaded.");
        result = { loading: false, error, data: null };
      }
      if (!signal.aborted) {
        setSettled({ request, result });
      }
    }

    void run();
    return () => controller.abort();
  }, [request]);

  return settled?.request === request ? settled.result : { loading: true, error: null, data: null };
}
