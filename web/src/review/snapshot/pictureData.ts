import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ApiResult } from "../../api/useApi";

/**
 * The answers snapshot pictures are drawn from, kept for one visit to a game's review. Each answer is asked for once
 * per visit, however many snapshots draw from it, and a failed answer is asked for again. A new visit starts a new
 * cache, so a game read again (a re-import under the same ID) is never drawn from an older answer.
 */
export type PictureCache = Map<string, Promise<unknown>>;

export const newPictureCache = (): PictureCache => new Map();

// The visit's requests share one signal, so none of them keeps going, or keeps the hosted site's waiting line up,
// once the review is left.
const visits = new WeakMap<PictureCache, AbortController>();

function visitSignal(cache: PictureCache) {
  let visit = visits.get(cache);
  if (!visit) {
    visit = new AbortController();
    visits.set(cache, visit);
  }
  return visit.signal;
}

/**
 * Ends the visit: stops its requests still on their way and forgets its answers. A later load in the same cache, such
 * as React mounting the review again in development, asks afresh.
 */
export function endPictureVisit(cache: PictureCache) {
  visits.get(cache)?.abort();
  visits.delete(cache);
  cache.clear();
}

/** The answer kept under `key` on this visit, asked for with `load` when there is none yet or it failed. */
export function keptAnswer<T>(kept: PictureCache, key: string, load: (signal: AbortSignal) => Promise<T>): Promise<T> {
  let answer = kept.get(key) as Promise<T> | undefined;
  if (!answer) {
    const asked = load(visitSignal(kept));
    answer = asked;
    kept.set(key, asked);
    // An answer stopped with an ended visit must not drop the answer asked for in its place.
    asked.catch(() => {
      if (kept.get(key) === asked) kept.delete(key);
    });
  }
  return answer;
}

const waiting = { loading: true, error: null, data: null } as const;

/**
 * The match data a snapshot is drawn from, asked for by `key`. The answers are kept in the visit's cache, so the same
 * data drawn in the note and again in the evaluation is asked for once.
 */
export function usePictureData<T>(cache: PictureCache, key: string, load: (signal: AbortSignal) => Promise<T>): ApiResult<T> {
  const [settled, setSettled] = useState<{ key: string; result: ApiResult<T> }>();
  const loader = useRef(load);
  useLayoutEffect(() => {
    loader.current = load;
  });

  useEffect(() => {
    let live = true;
    keptAnswer(cache, key, (signal) => loader.current(signal)).then(
      (data) => live && setSettled({ key, result: { loading: false, error: null, data } }),
      (cause) => live && setSettled({
        key,
        result: { loading: false, error: cause instanceof Error ? cause : new Error("The match data could not be loaded."), data: null },
      }),
    );
    return () => {
      live = false;
    };
  }, [cache, key]);

  return settled?.key === key ? settled.result : waiting;
}
