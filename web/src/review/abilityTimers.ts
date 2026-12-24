import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";
import { clockLabel } from "./roundClock";

type States = components["schemas"]["AbilityStates"];
type ChargeTimer = components["schemas"]["ChargeTimer"];
type ChargeSpan = components["schemas"]["ChargeSpan"];
type FuelTimer = components["schemas"]["FuelTimer"];
type FuelSpan = components["schemas"]["FuelSpan"];
type UltimateTimer = components["schemas"]["UltimateTimer"];
type UltimateSpan = components["schemas"]["UltimateSpan"];
type RuleBasis = components["schemas"]["RuleBasis"];

/** One ability's state at a moment, as the service worked it out (`scouter/ability_timers.py`, D-061). */
export type AbilityNow = {
  charge?: { timer: ChargeTimer; span: ChargeSpan | null; outUntil: number | null };
  fuel?: { timer: FuelTimer; span: FuelSpan | null };
  ultimate?: { timer: UltimateTimer; span: UltimateSpan | null };
};

/** What the roster shows for an ability: a short note under its icon, a ring or a fuel bar, and the full words. */
export type AbilityTimerView = {
  /** A few characters under the icon, such as "12s", "1 more kill", or "5/7" or "Ready" for the ultimate. */
  note?: string;
  /** How far a used charge is on its way back, from 0 to 1. */
  ring?: number;
  /** Fuel left at least, from 0 to 1. Null when it isn't known. */
  fuel?: number | null;
  /** The coach's words for the tooltip and screen readers. */
  text: string;
};

export const abilityKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

type Timed<T> = { time: number; value: T };

function timed<T extends { from_at: string }>(spans: T[]): Timed<T>[] {
  return spans.map(value => ({ time: timestampMicros(value.from_at), value }));
}

function latest<T>(entries: Timed<T>[], time: number): T | null {
  let found: T | null = null;
  for (const entry of entries) {
    if (entry.time > time) break;
    found = entry.value;
  }
  return found;
}

/**
 * Each player's ability timers, indexed once per round. The returned function gives, at a time in microseconds, each
 * player's abilities by `abilityKey` of the recorded ability id.
 */
export function indexAbilityStates(states: States | null | undefined) {
  const charges = (states?.charges ?? []).map(timer => ({
    timer, spans: timed(timer.spans),
    active: (timer.active ?? []).map(use => ({ from: timestampMicros(use.used_at), until: timestampMicros(use.ends_at) })),
  }));
  const fuel = (states?.fuel ?? []).map(timer => ({ timer, spans: timed(timer.spans) }));
  const ultimates = (states?.ultimates ?? []).map(timer => ({ timer, spans: timed(timer.spans) }));
  return (time: number) => {
    const players = new Map<string, Map<string, AbilityNow>>();
    const at = (playerId: string, abilityId: string) => {
      const abilities = players.get(playerId) ?? new Map<string, AbilityNow>();
      players.set(playerId, abilities);
      const key = abilityKey(abilityId);
      const now = abilities.get(key) ?? {};
      abilities.set(key, now);
      return now;
    };
    for (const { timer, spans, active } of charges) {
      const out = active.filter(use => use.from <= time && time < use.until).at(-1);
      at(timer.player_id, timer.ability_id).charge = { timer, span: latest(spans, time), outUntil: out?.until ?? null };
    }
    for (const { timer, spans } of fuel) at(timer.player_id, timer.ability_id).fuel = { timer, span: latest(spans, time) };
    for (const { timer, spans } of ultimates) {
      at(timer.player_id, timer.ability_id).ultimate = { timer, span: latest(spans, time) };
    }
    return players;
  };
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd"
  : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const seconds = (value: number) => `${Math.round(value * 10) / 10}s`;

function onPatch(rule: RuleBasis | null | undefined) {
  return rule ? ` on patch ${rule.patch}` : "";
}

/** A moment of the round as the round clock shows it, or nothing when the round's start isn't known. */
function clock(at: string | null | undefined, start: number) {
  if (!at || !Number.isFinite(start)) return null;
  return clockLabel(Math.max(0, (timestampMicros(at) - start) / 1_000_000));
}

function chargeView(name: string, { timer, span, outUntil }: NonNullable<AbilityNow["charge"]>, time: number,
  start: number): AbilityTimerView | null {
  const parts: string[] = [];
  let view: AbilityTimerView | null = null;
  if (timer.kind === "unknown") {
    return { text: `How ${name} comes back isn't known for this game's patch.` };
  }
  if (span?.status === "unknown") {
    view = { note: "?", text: `When ${name} comes back isn't known. ${span.unknown_reason ?? ""}`.trim() };
  } else if (span?.status === "recharging" && span.back_at && timer.seconds) {
    const left = Math.max(0, (timestampMicros(span.back_at) - time) / 1_000_000);
    const nth = span.charges === null ? "next" : ordinal(span.charges + span.due + 1);
    const used = clock(span.used_at, start);
    parts.push(`About ${seconds(Math.ceil(left))} until ${name}'s ${nth} charge comes back.`,
      `A charge comes back ${seconds(timer.seconds)} after it was used${onPatch(timer.rule)}.`,
      used ? `Worked out from when it was used or last came back, at ${used}.` : "Worked out from when it was used.");
    view = { note: `${Math.ceil(left)}s`, ring: Math.min(1, Math.max(0, 1 - left / timer.seconds)), text: "" };
  } else if (span?.status === "recharging" && span.kills_needed != null && timer.kills) {
    const used = clock(span.used_at, start);
    const more = span.kills_needed;
    parts.push(`${name} comes back after ${more} more ${more === 1 ? "kill" : "kills"}.`,
      `It comes back every ${plural(timer.kills, "kill")}${onPatch(timer.rule)}.`,
      used ? `Counted from ${used}.` : "Counted from when it was used.");
    view = { note: `${more} more ${more === 1 ? "kill" : "kills"}`, ring: 1 - more / timer.kills, text: "" };
  } else if (span?.status === "due") {
    const rule = timer.kind === "kills" && timer.kills
      ? `it comes back every ${plural(timer.kills, "kill")}${onPatch(timer.rule)}`
      : timer.seconds ? `a charge comes back ${seconds(timer.seconds)} after it was used${onPatch(timer.rule)}` : null;
    const count = span.due === 1 ? `${name} should be back by now` : `${span.due} charges of ${name} should be back by now`;
    parts.push(`${count}${rule ? `: ${rule}` : ""}. The records don't show it yet.`);
    // A full ring and no note: often the records only show a charge back at the next full report, such as a plant.
    view = { ring: 1, text: "" };
  }
  if (outUntil !== null && timer.duration_seconds) {
    const left = Math.max(0, (outUntil - time) / 1_000_000);
    parts.push(`The last ${name} lasts about ${seconds(Math.ceil(left))} more: it lasts ${seconds(timer.duration_seconds)}${onPatch(timer.rule)}.`);
    view ??= { note: `${Math.ceil(left)}s`, text: "" };
  }
  if (!view) return null;
  return { ...view, text: view.text || parts.join(" ") };
}

function fuelView(name: string, { timer, span }: NonNullable<AbilityNow["fuel"]>, time: number,
  start: number, nameOf: (id: string) => string): AbilityTimerView | null {
  if (!span) return null;
  const others = timer.pool.filter(id => abilityKey(id) !== abilityKey(timer.ability_id)).map(nameOf);
  const shared = others.length ? ` It shares its fuel with ${others.join(" and ")}.` : "";
  if (span.status === "full") return { fuel: 1, text: `Full fuel for ${name}.${shared}` };
  if (span.status === "unknown" || span.fuel_at_least === null || !timer.capacity) {
    return { fuel: null, text: `Fuel left for ${name} isn't known. ${span.unknown_reason ?? ""}`.trim() };
  }
  const elapsed = Math.max(0, (time - timestampMicros(span.from_at)) / 1_000_000);
  const fuel = Math.min(timer.capacity, Math.max(0, span.fuel_at_least + span.per_second * elapsed));
  const used = clock(span.used_at, start);
  if (fuel <= 0 && span.status === "holding") {
    const ranOut = clock(span.from_at, start);
    return { fuel: null, text: `Fuel left for ${name} isn't known. If it stayed on, the fuel ran out${ranOut ? ` at ${ranOut}` : ""}, and the rules${onPatch(timer.rule)} don't say how soon it starts to come back.${shared}` };
  }
  const share = fuel / timer.capacity;
  return {
    fuel: share,
    text: `At least about ${Math.floor(share * 100)}% fuel left for ${name}.${shared} The records show when it was turned on${used ? `, at ${used}` : ""}, not when it was turned off, so this counts it as on until the fuel ran out. Worked out from the fuel rules${onPatch(timer.rule)}.`,
  };
}

function ultimateView({ timer, span }: NonNullable<AbilityNow["ultimate"]>): AbilityTimerView | null {
  if (!span) return null;
  const needed = timer.points_needed;
  // As the round bar's card reads them: the points held whenever it was ready in this game, else the patch's rules.
  const neededText = needed === null
    ? "The points it needs aren't known for this game's patch."
    : timer.points_needed_from === "this game"
      ? `It needs ${plural(needed, "point")}, as it was ready at that many in this game.`
      : `It needs ${plural(needed, "point")}${onPatch(timer.rule)}.`;
  if (span.ready) return { note: "Ready", text: `Ultimate ready, as recorded. ${neededText}` };
  if (span.points === null && span.ready === null && needed === null) return null;
  const points = span.points === null ? "?" : String(span.points);
  const held = span.points === null ? "The records don't give the ultimate points." : `Ultimate points: ${span.points}, as recorded.`;
  return { note: needed === null ? points : `${points}/${needed}`, text: `${held} ${neededText}` };
}

/**
 * What the roster shows for one ability at a moment. `start` is the round's start in microseconds, and `nameOf` names
 * another of the player's abilities by its recorded id.
 */
export function abilityTimerView(name: string, now: AbilityNow | undefined, time: number, start: number,
  nameOf: (id: string) => string = id => id) {
  if (!now) return null;
  if (now.ultimate) return ultimateView(now.ultimate);
  if (now.fuel) return fuelView(name, now.fuel, time, start, nameOf);
  if (now.charge) return chargeView(name, now.charge, time, start);
  return null;
}
