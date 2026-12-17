import type { components } from "../api/schema";
import { kindNames, type TeamBuy } from "./stats/economy";
import type { TeamColours } from "./useCoachTeam";

type Economy = components["schemas"]["Economy"];
type Team = components["schemas"]["Team"];

/** Each team's buy in one round, the coach's team first (D-027). A team with no entry has none. */
export function roundBuys(economy: Economy, round: number, teams: Team[], colours: TeamColours) {
  return [...teams]
    .sort((a, b) => Number(colours.get(b.id) === "coach") - Number(colours.get(a.id) === "coach"))
    .map((team) => ({ team, buy: economy.buys?.find((buy) => buy.round_number === round && buy.team_id === team.id) }));
}

/** A team's kind of round in words, for screen readers on the round's chip: "Cloud9 full buy". */
export function buyWords(team: Team, buy: TeamBuy | undefined) {
  const name = team.name?.trim() || "Team unknown";
  if (!buy) return `${name} buy not recorded`;
  return `${name} ${buy.kind ? kindNames[buy.kind].toLowerCase() : "kind of round unknown"}`;
}
