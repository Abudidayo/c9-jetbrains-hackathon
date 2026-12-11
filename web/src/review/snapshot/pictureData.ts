import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ApiResult } from "../../api/useApi";

// Each answer is asked for once per visit, however many snapshots draw from it. A failed answer is asked for again.
const kept = new Map<string, Promise<unknown>>();

function keptAnswer<T>(key: string, load: () => Promise<T>): Promise<T> {
  let answer = kept.get(key) as Promise<T> | undefined;
  if (!answer) {
    answer = load();
    kept.set(key, answer);
    answer.catch(() => kept.delete(key));
  }
  return answer;
}

/** Forgets every answer kept for snapshots. For tests. */
export function forgetPictureData() {
  kept.clear();
}

const waiting = { loading: true, error: null, data: null } as const;

/**
 * The match data a snapshot is drawn from, asked for by `key`. The answers are kept for the visit, so the same data
 * drawn in the note and again in the evaluation is asked for once.
 */
export function usePictureData<T>(key: string, load: () => Promise<T>): ApiResult<T> {
  const [settled, setSettled] = useState<{ key: string; result: ApiResult<T> }>();
  const loader = useRef(load);
  useLayoutEffect(() => {
    loader.current = load;
  });

  useEffect(() => {
    let live = true;
    keptAnswer(key, () => loader.current()).then(
      (data) => live && setSettled({ key, result: { loading: false, error: null, data } }),
      (cause) => live && setSettled({
        key,
        result: { loading: false, error: cause instanceof Error ? cause : new Error("The match data could not be loaded."), data: null },
      }),
    );
    return () => {
      live = false;
    };
  }, [key]);

  return settled?.key === key ? settled.result : waiting;
}
