// The service timestamps player positions to the microsecond. Date.parse stops at milliseconds.
function microseconds(at: string) {
  const fraction = at.match(/\.(\d+)/)?.[1] ?? "";
  return Date.parse(at) * 1000 + Number(fraction.slice(3, 6).padEnd(3, "0"));
}

export function roundDuration(start?: string | null, end?: string | null) {
  if (!start || !end) return null;
  const duration = (microseconds(end) - microseconds(start)) / 1_000_000;
  return Number.isFinite(duration) && duration >= 0 ? duration : null;
}

export function replayTime(start: string | null, seconds: number) {
  if (!start) return null;
  const instant = microseconds(start) + Math.round(seconds * 1_000_000);
  if (!Number.isFinite(instant)) return null;
  const millis = Math.floor(instant / 1000);
  const remainder = String(instant - millis * 1000).padStart(3, "0");
  return new Date(millis).toISOString().replace("Z", remainder + "Z");
}

/** Time in the round to the whole second, as the clock shows it ("1:05"). */
export function clockLabel(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Time in the round with any fraction of a second kept ("1:05.25"), for the time slider's spoken value. */
export function exactClockLabel(seconds: number) {
  const fraction = String(seconds).split(".")[1];
  return `${clockLabel(seconds)}${fraction ? "." + fraction : ""}`;
}
