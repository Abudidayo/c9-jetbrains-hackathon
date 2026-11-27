import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { playbackClock, type PlaybackClock } from "./playbackClock";

/**
 * Runs `callback(tMs)` after every render of the owner and on every clock frame and seek, without re-rendering React. The place to move
 * Konva nodes or write DOM styles from the clock. `callback` may change between renders; the latest one is used.
 */
export function useClockFrame(callback: (tMs: number) => void, clock: PlaybackClock = playbackClock): void {
  const latest = useRef(callback);
  // After every render of the owner (its inputs may have changed): remember the callback and apply it once.
  useEffect(() => {
    latest.current = callback;
    callback(clock.getTime());
  });
  useEffect(() => clock.subscribe((tMs) => latest.current(tMs)), [clock]);
}

/**
 * A value derived from the clock time that re-renders the component only when it changes (compared with `equals`,
 * default `Object.is`): "which events are on the map" changes a few times a second, the time itself 60 times.
 */
export function useClockSelector<T>(
  select: (tMs: number) => T,
  equals: (a: T, b: T) => boolean = Object.is,
  clock: PlaybackClock = playbackClock,
): T {
  const cache = useRef<{ value: T } | null>(null);
  const selectRef = useRef(select);
  const equalsRef = useRef(equals);
  useEffect(() => {
    selectRef.current = select;
    equalsRef.current = equals;
  });
  const getSnapshot = useCallback(() => {
    const next = selectRef.current(clock.getTime());
    if (cache.current && equalsRef.current(cache.current.value, next)) return cache.current.value;
    cache.current = { value: next };
    return next;
  }, [clock]);
  const subscribe = useCallback((onChange: () => void) => clock.subscribe(onChange), [clock]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
