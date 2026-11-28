import type { Pin } from "@/contract/board-doc";

export type { Pin };
/** A real pin: the `pin` of a board item that is tied to a moment (null means always shown). */
export type PinData = NonNullable<Pin>;

/** A point of the loaded match: the NUMBER of the round on screen (not its index) and the time in that round. */
export interface Moment {
  roundNumber: number;
  tMs: number;
}

/** The window a pin gets when nothing else is chosen: it shows from 5 s before to 5 s after its moment. */
export const DEFAULT_PIN_WINDOW_MS = 5000;

export const PIN_WINDOW_CHOICES = [
  { id: "2s", label: "2 s", windowMs: 2000 },
  { id: "5s", label: "5 s", windowMs: DEFAULT_PIN_WINDOW_MS },
  { id: "10s", label: "10 s", windowMs: 10_000 },
] as const;

/** The window choice that covers the whole round, whatever the moment the pin was set at. */
export const WHOLE_ROUND = "round" as const;
export type PinWindowChoice = (typeof PIN_WINDOW_CHOICES)[number]["windowMs"] | typeof WHOLE_ROUND;

/**
 * Whether an item shows at a moment of the match.
 *  - An unpinned item (`pin: null`) always shows, whatever is loaded.
 *  - A pinned item shows only when the moment can be resolved against the match the board names (`moment` is null when
 *    no match is loaded, or another one is) and the round is the pin's round (by round NUMBER) and the time is within
 *    `window_ms` of the pin's time, both ends included.
 */
export function isItemVisibleAt(item: { pin: Pin }, moment: Moment | null): boolean {
  const pin = item.pin;
  if (pin === null) return true;
  if (moment === null) return false;
  return moment.roundNumber === pin.round && Math.abs(moment.tMs - pin.t_ms) <= pin.window_ms;
}

/** A schema-valid pin (the contract wants integers) at a moment, visible for `windowMs` either side of it. */
export function makePin(roundNumber: number, tMs: number, windowMs: number = DEFAULT_PIN_WINDOW_MS): PinData {
  return {
    round: Math.max(1, Math.round(roundNumber)),
    t_ms: Math.max(0, Math.round(tMs)),
    window_ms: Math.max(0, Math.round(windowMs)),
  };
}

/** A window centred on `tMs` that reaches both ends of a round `endMs` long ("whole round"). */
export function wholeRoundWindowMs(tMs: number, endMs: number): number {
  return Math.max(0, Math.ceil(Math.max(tMs, endMs - tMs)));
}

/** Whether the pin's window covers the round from its start to `endMs`. */
export function isWholeRound(pin: PinData, endMs: number): boolean {
  return endMs > 0 && pin.t_ms - pin.window_ms <= 0 && pin.t_ms + pin.window_ms >= endMs;
}

/** The window an existing pin ends up with when the user picks a choice. */
export function windowFor(choice: PinWindowChoice, tMs: number, endMs: number): number {
  return choice === WHOLE_ROUND ? wholeRoundWindowMs(tMs, endMs) : choice;
}

/** `m:ss` for a time in a round (whole seconds; the playback clock shows tenths, a note does not need them). */
export function formatMomentTime(tMs: number): string {
  const seconds = Math.max(0, Math.round(tMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** "Round 2 - 0:27". */
export function describeMoment(pin: Pick<PinData, "round" | "t_ms">): string {
  return `Round ${pin.round} - ${formatMomentTime(pin.t_ms)}`;
}

/** "5 s either side" or "whole round". `endMs` is the round's length when it is known (the match is loaded). */
export function describeWindow(pin: PinData, endMs: number | null): string {
  if (endMs !== null && isWholeRound(pin, endMs)) return "whole round";
  const seconds = pin.window_ms / 1000;
  return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)} s either side`;
}

/** Pinned items in the order a person reads them: by round, then time, then the order on the board. */
export function sortPinned<T extends { pin: Pin }>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .filter((entry): entry is { item: T & { pin: PinData }; index: number } => entry.item.pin !== null)
    .sort(
      (a, b) => a.item.pin.round - b.item.pin.round || a.item.pin.t_ms - b.item.pin.t_ms || a.index - b.index,
    )
    .map((entry) => entry.item);
}
