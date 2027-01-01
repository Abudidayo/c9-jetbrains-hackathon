import type { components } from "../../api/schema";
import { sideWord } from "../roundHalves";

export type BuyKind = components["schemas"]["BuyKind"];
export type TeamBuy = components["schemas"]["TeamBuy"];
export type EconomyRule = components["schemas"]["Economy"]["rule"];
type Team = components["schemas"]["Team"];

/** The teams of the Economy chart, the coach's first, each in the colour the review gives it. */
export type Teams = { team: Team; colour: "coach" | "opponent" }[];

export function economyTeams(coachTeam: Team | undefined, opponentTeam: Team | undefined): Teams {
  return [
    coachTeam && { team: coachTeam, colour: "coach" as const },
    opponentTeam && { team: opponentTeam, colour: "opponent" as const },
  ].filter((entry) => entry !== undefined);
}

/** The chart's name as the camera and a snapshot's title give it: "North and South". */
export const chartName = (teams: Teams) => teams.map(({ team }) => team.name?.trim() || "Team unknown").join(" and ");

// The Buy levels card's bar runs to at least this value, so a full buy has room past where it starts.
export const LEVELS_TOP = 28_000;

// Display names only. What counts as which kind is decided by the service and arrives as `kind`.
export const kindNames: Record<BuyKind, string> = {
  pistol: "Pistol round",
  "full buy": "Full buy",
  "half buy": "Half buy",
  eco: "Eco",
};

/**
 * The buy level whose colour a kind of round glows in on the round bar, cheap to expensive (D-057). A pistol round has
 * its own place at the start of each half and no glow, as on the chart, where it is marked on the points.
 */
export const kindGlow: Record<BuyKind, "eco" | "half" | "full" | undefined> = {
  pistol: undefined,
  eco: "eco",
  "half buy": "half",
  "full buy": "full",
};

/** The kind in a word, for the Economy grid's small cells: "Full buy" is "Full". */
export const kindShort = (kind: BuyKind) => kindNames[kind].replace(/ (buy|round)$/, "");

const numbers = new Intl.NumberFormat("en-US");

export function formatValue(value: number) {
  return numbers.format(value);
}

/** The side in a coach's words, "Attack" or "Defense", as the round bar names the halves. Any other code is unknown. */
export function sideName(side: string | null) {
  const word = sideWord(side);
  return word === "attack" ? "Attack" : word === "defense" ? "Defense" : null;
}

/** Every round from 1 to the highest one named, so a round nobody recorded keeps its own empty column. */
export function roundAxis(...roundLists: readonly (readonly number[])[]) {
  const highest = Math.max(0, ...roundLists.flat());
  return Array.from({ length: highest }, (_, index) => index + 1);
}

/**
 * The three levels, bounded by the rule the service sent and named as every other place names the service's kinds
 * (`kindNames`). Pistol rounds are marked on the points instead.
 */
export function buyBands(rule: EconomyRule, top: number) {
  return [
    { id: "full", name: kindNames["full buy"], from: rule.full_buy_from, to: top },
    { id: "half", name: kindNames["half buy"], from: rule.half_buy_from, to: rule.full_buy_from },
    { id: "eco", name: kindNames.eco, from: 0, to: rule.half_buy_from },
  ] as const;
}
