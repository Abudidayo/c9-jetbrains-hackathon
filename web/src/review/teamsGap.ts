import type { components } from "../api/schema";

/** Why a view that needs both sides has none: the game's record lacks a team, or the coach's team isn't known yet. */
export function teamsGap(teams: readonly components["schemas"]["Team"][]) {
  return teams.length < 2 ? "Teams not recorded" : "Your team is not set";
}
