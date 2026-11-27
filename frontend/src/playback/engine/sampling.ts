import type { Point, TrackIndex } from "./types";

/** Largest index `i` with `values[i] <= x` (binary search), or -1 when `x` is before the first value. */
export function lastIndexAtOrBefore(values: readonly number[], length: number, x: number): number {
  let lo = 0;
  let hi = length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid]! <= x) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Smallest index `i` with `values[i] >= x` (binary search), or `length` when there is none. */
export function firstIndexAtOrAfter(values: readonly number[], length: number, x: number): number {
  let lo = 0;
  let hi = length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Where a track says a player is at one moment. */
export type TrackSample =
  | { kind: "position"; point: Point }
  /** Before the first sample. */
  | { kind: "before" }
  /** Between two samples that are further apart than the gap limit. `lastKnown` is the earlier sample. */
  | { kind: "gap"; lastKnown: Point }
  /** After the last sample. */
  | { kind: "ended"; lastKnown: Point };

const at = (track: TrackIndex, i: number): Point => ({ x: track.x[i]!, y: track.y[i]! });

/**
 * The position on a track at `tMs`: exactly the sample at a sample time, a straight line between two samples that are
 * close enough, and "unknown" (never an interpolation) before the first sample, inside a gap and after the last one.
 */
export function sampleTrack(track: TrackIndex, tMs: number): TrackSample {
  const n = track.length;
  if (n === 0) return { kind: "before" };
  const i = lastIndexAtOrBefore(track.t, n, tMs);
  if (i < 0) return { kind: "before" };
  const t0 = track.t[i]!;
  if (t0 === tMs) return { kind: "position", point: at(track, i) };
  if (i === n - 1) return { kind: "ended", lastKnown: at(track, i) };
  const t1 = track.t[i + 1]!;
  const span = t1 - t0;
  if (span > track.maxGapMs) return { kind: "gap", lastKnown: at(track, i) };
  const u = (tMs - t0) / span;
  return {
    kind: "position",
    point: {
      x: track.x[i]! + (track.x[i + 1]! - track.x[i]!) * u,
      y: track.y[i]! + (track.y[i + 1]! - track.y[i]!) * u,
    },
  };
}

/** The last sample at or before `tMs` (or the very last one when `tMs` is before them all), or null for no samples. */
export function lastSampleAt(track: TrackIndex, tMs: number): Point | null {
  if (track.length === 0) return null;
  const i = lastIndexAtOrBefore(track.t, track.length, tMs);
  return at(track, i < 0 ? track.length - 1 : i);
}

/**
 * The recent path of a player as flat `[x0, y0, x1, y1, ...]` game coordinates, ending at `end` (the live position):
 * the samples of the last `windowMs` that belong to the same unbroken stretch as `end` (nothing before a gap).
 */
export function trailPoints(track: TrackIndex, tMs: number, windowMs: number, end: Point): number[] {
  const n = track.length;
  const last = lastIndexAtOrBefore(track.t, n, tMs);
  const from = firstIndexAtOrAfter(track.t, n, tMs - windowMs);
  const out: number[] = [];
  for (let i = from; i <= last; i++) {
    if (i > from && track.t[i]! - track.t[i - 1]! > track.maxGapMs) out.length = 0;
    out.push(track.x[i]!, track.y[i]!);
  }
  out.push(end.x, end.y);
  return out;
}
