import { timestampMicros } from "../api/timestamps";

export function roundDuration(start?: string | null, end?: string | null) {
  if (!start || !end) return null;
  const duration = secondsFrom(timestampMicros(start), end);
  return Number.isFinite(duration) && duration >= 0 ? duration : null;
}

export function secondsFrom(startMicros: number, at: string) {
  return (timestampMicros(at) - startMicros) / 1_000_000;
}

/** Time in the round to the whole second, as the clock shows it ("1:05"). */
export function clockLabel(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
