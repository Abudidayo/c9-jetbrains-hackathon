import { abilityInfo } from "../map/abilities";
import type { StarUses } from "../map/frame";

const count = (value: number | null) => value ?? "?";

/**
 * What Astra's stars item in the roster says: the stars left to place, from the match data's charges, and what the
 * service counted she did with them so far this round (`scouter/stars.py`). The match data records placing a star and
 * each use of one, but not where a star sits, which kind of E use it was, or a star coming back to her.
 */
export function starsText(agent: string | null, left: number | null, uses: StarUses | undefined): string {
  const name = (id: string) => abilityInfo(agent, id).name;
  const lines = [left === null ? "Stars: how many are left to place isn't recorded." : `Stars: ${left} left to place.`];
  if (!uses) lines.push("What Astra did with her stars this round isn't recorded yet.");
  else {
    lines.push(`So far this round: ${count(uses.placed)} placed, then ${count(uses.gravity_well)} ${name("gravity-well")}, `
      + `${count(uses.nova_pulse)} ${name("nova-pulse")} and ${count(uses.nebula_or_dissipate)} ${name("nebula-dissipate")}, `
      + "from the uses the match data recorded.");
    const reason = Object.values(uses.missing)[0];
    if (reason) lines.push(reason);
  }
  lines.push("Nebula and Dissipate are one ability in the match data, so either could be meant. A star coming back to "
    + "her has no record of its own, so it isn't counted. Where each star sits isn't recorded, only where Astra stood.");
  return lines.join("\n");
}

/** The short note beside the stars item: how many she placed so far this round, or "?" when not known. */
export function placedNote(uses: StarUses | undefined) {
  return `${count(uses?.placed ?? null)} placed`;
}
