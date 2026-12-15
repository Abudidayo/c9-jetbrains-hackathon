import { normaliseTeamName } from "./teamLogos";

// Use the Library's own ID. The invented game and local imports can have different IDs.
export function cloud9In<T extends { id: string; name: string | null }>(teams: readonly T[]) {
  return teams.find(team => team.id.trim() && normaliseTeamName(team.name ?? "") === "cloud9")
    ?? teams.find(team => team.id.trim() && normaliseTeamName(team.name ?? "") === "c9");
}
