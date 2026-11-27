/**
 * The playback clock: the one place that knows what time it is in the round while it plays.
 *
 * Time advances by the real time between two animation frames x the speed. It is read directly (`getTime()`), and
 * `subscribe` calls back on every frame and on every seek, so the map can move ten dots at the display's frame rate
 * without a React render. The store gets a throttled copy for the UI (`onUiTime`, about 12 times a second while
 * playing, always on a seek, a pause and the end), so a slider or a readout can follow cheaply.
 *
 * It does not import React or the store: the slice connects it (`configure`), and tests build their own with a fake
 * `requestFrame`.
 */

export type ClockListener = (tMs: number) => void;

export interface ClockHandlers {
  /** The throttled time for the UI, written to the store. `reason` says why this write happened. */
  onUiTime?: (tMs: number, reason: "tick" | "seek" | "pause" | "end") => void;
  /** Time reached the end of the round while playing; the clock has already stopped. */
  onEnded?: () => void;
}

export interface ClockOptions {
  requestFrame?: (callback: (timestamp: number) => void) => number;
  cancelFrame?: (handle: number) => void;
  /** At most one UI write per this many real milliseconds while playing (default 80, about 12 Hz). */
  uiIntervalMs?: number;
  /**
   * The most real time one frame may add (default 250). A tab that was hidden gets one huge gap between frames; this
   * keeps playback from jumping ahead when it returns.
   */
  maxFrameMs?: number;
}

export interface PlaybackClock {
  getTime(): number;
  getSpeed(): number;
  isPlaying(): boolean;
  /** Where the round ends; time never goes past it. Moves time back inside if it was beyond. */
  setEnd(endMs: number): void;
  getEnd(): number;
  /** Jump to a time (clamped to 0..end). Notifies subscribers and the UI at once, whether playing or not. */
  seek(tMs: number): number;
  /** Start advancing. Does nothing at the end of the round (the caller decides what that means). */
  play(): void;
  pause(): void;
  setSpeed(speed: number): void;
  /** Called on every frame while playing and on every seek. Returns the unsubscribe function. */
  subscribe(listener: ClockListener): () => void;
  configure(handlers: ClockHandlers): void;
  dispose(): void;
}

export function createPlaybackClock(options: ClockOptions = {}): PlaybackClock {
  const requestFrame =
    options.requestFrame ?? ((cb: (timestamp: number) => void) => globalThis.requestAnimationFrame(cb));
  const cancelFrame = options.cancelFrame ?? ((handle: number) => globalThis.cancelAnimationFrame(handle));
  const uiIntervalMs = options.uiIntervalMs ?? 80;
  const maxFrameMs = options.maxFrameMs ?? 250;

  let time = 0;
  let end = 0;
  let speed = 1;
  let playing = false;
  let frame: number | null = null;
  let lastTimestamp: number | null = null;
  let lastUiTimestamp = -Infinity;
  let handlers: ClockHandlers = {};
  const listeners = new Set<ClockListener>();

  const notify = () => {
    for (const listener of listeners) listener(time);
  };

  const cancel = () => {
    if (frame !== null) cancelFrame(frame);
    frame = null;
  };

  const schedule = () => {
    frame = requestFrame(tick);
  };

  function tick(timestamp: number) {
    frame = null;
    if (!playing) return;
    // The first frame after a start (or a return to a hidden tab) only sets the reference; it adds no time.
    const elapsed = lastTimestamp === null ? 0 : Math.min(Math.max(timestamp - lastTimestamp, 0), maxFrameMs);
    lastTimestamp = timestamp;
    time = Math.min(time + elapsed * speed, end);
    if (time >= end) {
      playing = false;
      lastTimestamp = null;
      notify();
      handlers.onUiTime?.(time, "end");
      handlers.onEnded?.();
      return;
    }
    notify();
    if (timestamp - lastUiTimestamp >= uiIntervalMs) {
      lastUiTimestamp = timestamp;
      handlers.onUiTime?.(time, "tick");
    }
    schedule();
  }

  const onVisibility = () => {
    // Whatever happened while the page was hidden is not playback time.
    lastTimestamp = null;
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);

  return {
    getTime: () => time,
    getSpeed: () => speed,
    isPlaying: () => playing,
    getEnd: () => end,
    setEnd(endMs) {
      end = Math.max(0, Number.isFinite(endMs) ? endMs : 0);
      if (time > end) time = end;
    },
    seek(tMs) {
      time = Math.min(Math.max(Number.isFinite(tMs) ? tMs : 0, 0), end);
      // A seek restarts the frame reference so the next frame does not add the time spent before it.
      lastTimestamp = null;
      notify();
      handlers.onUiTime?.(time, "seek");
      return time;
    },
    play() {
      if (playing || time >= end) return;
      playing = true;
      lastTimestamp = null;
      lastUiTimestamp = -Infinity;
      schedule();
    },
    pause() {
      if (!playing) return;
      playing = false;
      cancel();
      lastTimestamp = null;
      handlers.onUiTime?.(time, "pause");
    },
    setSpeed(next) {
      if (Number.isFinite(next) && next > 0) speed = next;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    configure(next) {
      handlers = next;
    },
    dispose() {
      cancel();
      playing = false;
      listeners.clear();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}

/** The app's clock. The playback slice connects it to the store; the map layer and the strip read it. */
export const playbackClock: PlaybackClock = createPlaybackClock();
