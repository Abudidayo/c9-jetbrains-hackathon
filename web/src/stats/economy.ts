import type { components } from "../api/schema";

export type BuyKind = components["schemas"]["BuyKind"];
export type TeamBuy = components["schemas"]["TeamBuy"];

// The chart always shows 0 to 28,000. A game that went higher stretches the top, so no value is cut off.
export const CHART_TOP = 28_000;
const TOP_STEP = 4_000;

// Display names only. What counts as which kind is decided by the service and arrives as `kind`.
export const kindNames: Record<BuyKind, string> = {
  pistol: "Pistol round",
  "full buy": "Full buy",
  "half buy": "Half buy",
  eco: "Eco",
};

const numbers = new Intl.NumberFormat("en-US");

export function formatValue(value: number) {
  return numbers.format(value);
}

export function chartTop(values: readonly (number | null)[]) {
  const highest = Math.max(0, ...values.filter((value): value is number => value !== null));
  return Math.max(CHART_TOP, Math.ceil(highest / TOP_STEP) * TOP_STEP);
}

// Runs of consecutive recorded values. A missing value ends the run, so the line has a gap and never drops to zero.
export function runs<T>(items: readonly T[], isRecorded: (item: T) => boolean): T[][] {
  const result: T[][] = [];
  let current: T[] = [];
  for (const item of items) {
    if (isRecorded(item)) {
      current.push(item);
    } else if (current.length) {
      result.push(current);
      current = [];
    }
  }
  if (current.length) result.push(current);
  return result;
}

export function sideName(side: string | null) {
  return side ? side.charAt(0).toUpperCase() + side.slice(1) : null;
}
