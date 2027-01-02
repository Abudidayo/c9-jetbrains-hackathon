import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getRound } from "../api/client";
import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";
import { useApi } from "../api/useApi";
import { AppearanceContext } from "../map/appearance";
import { emptyFrame, indexRound } from "../map/frame";
import { roundDuration } from "./roundClock";

type Round = components["schemas"]["Round"];

// Half speed is the settings' slow motion; the player's fast forward steps through 2x and 4x and back to normal.
export type Speed = 0.5 | 1 | 2 | 4;
const fastForward: Record<Speed, Speed> = { 0.5: 2, 1: 2, 2: 4, 4: 1 };
const maxElapsedSeconds = 0.25;

/** What the player settings change about playing: where a round opens and whether the next one follows. */
export interface PlayOptions {
  skipBuy: boolean;
  autoNext: boolean;
}

/**
 * Where a round opens: at its barrier drop when the coach skips the buy phase and the record has the drop, else at its
 * start. A drop the record doesn't have is never guessed.
 */
function openingSeconds(round: Round | undefined, skipBuy: boolean) {
  const drop = round?.clock?.barriers_drop;
  const duration = round ? roundDuration(round.started_at, round.ended_at) : null;
  // zero-ok: the round's start, not a count.
  if (!skipBuy || typeof drop !== "number" || drop < 0 || (duration !== null && drop > duration)) return 0;
  return drop;
}

/** The address of a game's review at a round, and at a moment in it when one is given. */
export function roundAddress(gameId: string, roundNumber: number, seconds: number | null) {
  const moment = seconds === null ? "" : `&seconds=${seconds}`;
  return `/library/games/${encodeURIComponent(gameId)}?round=${roundNumber}${moment}`;
}

/** Where the review's address says to open. The first round when it names none, or not one in the record. */
function openingPosition(rounds: Round[] | null, address: URLSearchParams, skipBuy: boolean) {
  const index = rounds?.findIndex(({ number }) => String(number) === address.get("round")) ?? -1;
  const round = rounds?.[index];
  const named = address.get("seconds");
  // An address without a moment opens where any round opens.
  const seconds = named === null ? openingSeconds(round, skipBuy) : Number(named);
  if (!round || !Number.isFinite(seconds) || seconds < 0) return { index: 0, seconds: openingSeconds(rounds?.[0], skipBuy) };
  return { index, seconds: Math.min(seconds, roundDuration(round.started_at, round.ended_at) ?? seconds) };
}

/** The clock over a game's rounds. It opens where `address` says; later changes to the address don't move it. */
export function useRoundPlayback(gameId: string, rounds: Round[] | null, address: URLSearchParams,
  options: PlayOptions = { skipBuy: false, autoNext: true }) {
  // Read when a round opens, so changing a setting never moves the clock by itself.
  const play = useRef(options);
  useLayoutEffect(() => { play.current = options; });
  // `jumped` stays true until the clock next moves on by itself, so crowded portraits snap into place wherever the
  // coach goes, at the start of a round and on Play.
  const [position, setPosition] = useState(() => ({ ...openingPosition(rounds, address, options.skipBuy), playing: false, jumped: false }));
  const [speed, setSpeed] = useState<Speed>(1);
  // With take control the clock runs a little faster or slower to catch up with the person followed (D-068).
  const nudge = useRef(1);
  const [scrubbing, setScrubbing] = useState(false);
  const { index, seconds, playing, jumped } = position;
  const round = rounds?.[index];
  const number = round?.number;
  const clocks = useMemo(() => rounds?.map(({ started_at, ended_at }) => ({
    start: started_at ? timestampMicros(started_at) : NaN,
    duration: roundDuration(started_at, ended_at),
  })) ?? [], [rounds]);
  const start = clocks[index]?.start ?? NaN;
  const duration = clocks[index]?.duration ?? null;
  const [attempt, setAttempt] = useState(0);
  const load = useCallback(async (signal: AbortSignal) => {
    void attempt; // Give useApi a fresh request for the same round on retry.
    if (number === undefined) return null;
    // A discarded effect (such as Strict Mode's first setup) should not start a request.
    await Promise.resolve();
    signal.throwIfAborted();
    return getRound(gameId, number, signal);
  }, [gameId, number, attempt]);
  const retryRound = () => setAttempt(current => current + 1);
  const request = useApi(load);
  const loaded = request.data !== null;
  const failed = request.error !== null;
  const frameAt = useMemo(() => request.data && indexRound(request.data), [request.data]);
  const { movement } = useContext(AppearanceContext);
  const frame = frameAt && Number.isFinite(start) ? frameAt(start + Math.round(seconds * 1_000_000), movement) : emptyFrame;
  // A round that failed to load has nothing to play, so playback stops there instead of running the clock over an
  // empty map into the next round.
  if (failed && playing) setPosition(current => ({ ...current, playing: false }));

  const pause = useCallback(() => {
    setPosition(current => current.playing ? { ...current, playing: false } : current);
    setScrubbing(false);
  }, []);

  function toggle() {
    if (!duration || failed || document.hidden) return;
    setPosition(current => current.playing
      ? { ...current, playing: false }
      : { ...current, playing: true, jumped: true,
        seconds: current.seconds >= duration ? openingSeconds(rounds?.[current.index], play.current.skipBuy) : current.seconds });
  }

  const selectRound = useCallback((next: number) => {
    if (!clocks[next]) return;
    setScrubbing(false);
    setPosition(current => ({
      index: next, seconds: openingSeconds(rounds?.[next], play.current.skipBuy),
      playing: current.playing && Boolean(clocks[next].duration), jumped: true,
    }));
  }, [clocks, rounds]);

  function seek(next: number) {
    if (duration === null || !Number.isFinite(next)) return;
    setPosition(current => ({ ...current, seconds: Math.max(0, Math.min(duration, next)), jumped: true }));
  }

  // Open a round at a moment, paused, never past that round's recorded end.
  function jumpTo(next: number, at: number) {
    const clock = clocks[next];
    if (!clock || !Number.isFinite(at)) return;
    setScrubbing(false);
    setPosition({ index: next, seconds: Math.max(0, clock.duration === null ? at : Math.min(clock.duration, at)),
      playing: false, jumped: true });
  }

  /** Someone else's moment, with take control: a round, a moment in it, and playing or not. */
  const follow = useCallback((next: number, at: number, play: boolean) => {
    const clock = clocks[next];
    if (!clock || !Number.isFinite(at)) return;
    setScrubbing(false);
    const seconds = Math.max(0, clock.duration === null ? at : Math.min(clock.duration, at));
    setPosition({ index: next, seconds, playing: play && Boolean(clock.duration) && !document.hidden, jumped: true });
  }, [clocks]);

  const setNudge = useCallback((rate: number) => { nudge.current = rate; }, []);

  useEffect(() => {
    const onVisibilityChange = () => { if (document.hidden) pause(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [pause]);

  useEffect(() => {
    if (!scrubbing) return;
    const release = () => setScrubbing(false);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", release);
    };
  }, [scrubbing]);

  useEffect(() => {
    if (!playing || !duration || !loaded || scrubbing) return;
    const end = duration;
    let previous: number | undefined;
    let animation: number;
    function tick(now: number) {
      if (document.hidden) return;
      if (previous !== undefined && now > previous) {
        const step = Math.min((now - previous) / 1000, maxElapsedSeconds) * speed * nudge.current;
        setPosition(current => {
          if (!current.playing || current.index !== index) return current;
          const next = play.current.autoNext ? clocks[index + 1] : undefined;
          // Keep the round's last frame before opening the next.
          if (current.seconds >= end && next) {
            return { index: index + 1, seconds: openingSeconds(rounds?.[index + 1], play.current.skipBuy),
              playing: Boolean(next.duration), jumped: true };
          }
          const seconds = Math.min(Math.round((current.seconds + step) * 1_000_000) / 1_000_000, end);
          return { index, seconds, playing: Boolean(next) || seconds < end, jumped: false };
        });
      }
      previous = now;
      animation = requestAnimationFrame(tick);
    }
    animation = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animation);
  }, [clocks, duration, index, loaded, playing, rounds, scrubbing, speed]);

  return {
    index, round, start, duration, seconds, playing, speed, scrubbing, frame, frameAt,
    request: request.error ? { ...request, retry: retryRound } : request,
    // Crowded portraits ease into place only while the clock runs on by itself.
    glide: playing && !scrubbing && !jumped,
    /** Playing, and the clock runs now: it waits while the round loads and while the time slider is dragged. */
    running: playing && Boolean(duration) && loaded && !scrubbing,
    pause, toggle, selectRound, seek, jumpTo, setScrubbing, follow,
    setSpeed: setSpeed as (speed: Speed) => void,
    setNudge,
    retryRound,
    /** Slow motion on or off. */
    setSlow: (slow: boolean) => setSpeed(slow ? 0.5 : 1),
    /** Faster, 2x then 4x, then normal speed again. */
    fastForward: () => setSpeed(current => fastForward[current]),
  };
}
