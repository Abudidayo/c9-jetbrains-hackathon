import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";

type RoundClock = components["schemas"]["RoundClock"];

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

/**
 * Time left on a clock counting down, as the game shows it: up to the next whole second, so it reads 1:40 as the
 * barriers drop and 0:00 only once the time is up. Never below 0:00.
 */
export function timeLeftLabel(seconds: number) {
  return clockLabel(Math.ceil(Math.max(0, Math.round(seconds * 1000) / 1000)));
}

/** What the in-game clock shows at a moment, in a coach's words, and why the time left is unknown when it is. */
export interface ClockWords {
  text: string;
  why?: string;
}

/**
 * The in-game clock at `seconds` from the start of the round, from the service's clock for the round: the time left in
 * the buy phase, in the round or on the spike, or what ended the spike or the round. Missing times say so, never 0:00.
 */
export function clockWords(clock: RoundClock | null | undefined, seconds: number, missing?: string): ClockWords {
  // The service sends the stretches in order. A moment before the first is in the first.
  const stretch = clock?.stretches.filter(item => item.starts <= seconds).at(-1) ?? clock?.stretches[0];
  if (!clock || !stretch) return { text: "Time left unknown", why: missing ?? "The round's clock was not recorded." };
  const left = stretch.zero_at === null ? null : timeLeftLabel(stretch.zero_at - seconds);
  const why = stretch.unknown ?? undefined;
  switch (stretch.shows) {
    case "buy_phase": return left ? { text: `Buy phase: ${left} left` } : { text: "Buy phase: time left unknown", why };
    case "round": return left ? { text: `${left} left in the round` } : { text: "Time left in the round unknown", why };
    case "spike":
      return left
        ? { text: `Spike planted: ${left} of ${timeLeftLabel(clock.spike_seconds)} left` }
        : { text: "Spike planted: time left unknown", why };
    case "spike_defused": return { text: "Spike defused" };
    case "spike_detonated": return { text: "Spike exploded" };
    case "round_over": return { text: "Round over" };
  }
}
