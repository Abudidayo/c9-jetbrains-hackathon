import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getRound } from "../api/client";
import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";
import { useApi } from "../api/useApi";
import { AppearanceContext } from "../map/appearance";
import { emptyFrame, indexRound } from "../map/frame";
import { roundDuration } from "./roundClock";

type Round = components["schemas"]["Round"];

const speeds = [1, 2, 4, 8] as const;
const maxElapsedSeconds = 0.25;

/** The address of a game's review at a round, and at a moment in it when one is given. */
export function roundAddress(gameId: string, roundNumber: number, seconds: number | null) {
  const moment = seconds === null ? "" : `&seconds=${seconds}`;
  return `/library/games/${encodeURIComponent(gameId)}?round=${roundNumber}${moment}`;
}

/** Where the review's address says to open. The first round when it names none, or not one in the record. */
function openingPosition(rounds: Round[] | null, address: URLSearchParams) {
  const index = rounds?.findIndex(({ number }) => String(number) === address.get("round")) ?? -1;
  const round = rounds?.[index];
  // zero-ok: the round's start, not a count. An address without a moment opens there.
  const seconds = Number(address.get("seconds") ?? 0);
  if (!round || !Number.isFinite(seconds) || seconds < 0) return { index: 0, seconds: 0 };
  return { index, seconds: Math.min(seconds, roundDuration(round.started_at, round.ended_at) ?? seconds) };
}

/** The clock over a game's rounds. It opens where `address` says; later changes to the address don't move it. */
export function useRoundPlayback(gameId: string, rounds: Round[] | null, address: URLSearchParams) {
  // `jumped` stays true until the clock next moves on by itself, so crowded portraits snap into place wherever the
  // coach goes, at the start of a round and on Play.
  const [position, setPosition] = useState(() => ({ ...openingPosition(rounds, address), playing: false, jumped: false }));
  const [speed, setSpeed] = useState<(typeof speeds)[number]>(4);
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
  const load = useCallback(async (signal: AbortSignal) => {
    if (number === undefined) return null;
    // A discarded effect (such as Strict Mode's first setup) should not start a request.
    await Promise.resolve();
    signal.throwIfAborted();
    return getRound(gameId, number, signal);
  }, [gameId, number]);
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
      : { ...current, playing: true, seconds: current.seconds >= duration ? 0 : current.seconds, jumped: true });
  }

  const selectRound = useCallback((next: number) => {
    if (!clocks[next]) return;
    setScrubbing(false);
    setPosition(current => ({
      index: next, seconds: 0, playing: current.playing && Boolean(clocks[next].duration), jumped: true,
    }));
  }, [clocks]);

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
        const step = Math.min((now - previous) / 1000, maxElapsedSeconds) * speed;
        setPosition(current => {
          if (!current.playing || current.index !== index) return current;
          const next = clocks[index + 1];
          // Keep the round's last frame before starting the next at 0:00.
          if (current.seconds >= end && next) {
            return { index: index + 1, seconds: 0, playing: Boolean(next.duration), jumped: true };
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
  }, [clocks, duration, index, loaded, playing, scrubbing, speed]);

  return {
    index, round, start, duration, seconds, playing, speed, scrubbing, frame, frameAt, request,
    // Crowded portraits ease into place only while the clock runs on by itself.
    glide: playing && !scrubbing && !jumped,
    pause, toggle, selectRound, seek, jumpTo, setScrubbing,
    cycleSpeed: () => setSpeed(current => speeds[(speeds.indexOf(current) + 1) % speeds.length]),
  };
}
