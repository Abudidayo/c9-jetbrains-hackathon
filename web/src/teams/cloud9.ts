import { normaliseTeamName } from "./teamLogos";

type Named = { id: string; name: string | null };

// The only place Cloud9 is found by name (D-041). Use the Library's own ID: the invented game and local imports can
// have different IDs.
export function cloud9In<T extends Named>(teams: readonly T[]): T | undefined {
  return teams.find(team => team.id.trim() && normaliseTeamName(team.name ?? "") === "cloud9")
    ?? teams.find(team => team.id.trim() && normaliseTeamName(team.name ?? "") === "c9");
}

export function cloud9GcIn<T extends Named>(teams: readonly T[]): T | undefined {
  return teams.find(team => team.id.trim() && /^(?:cloud9|c9)(?:gc|gamechangers)$/.test(normaliseTeamName(team.name ?? "")));
}

// Prefer the main roster, then Game Changers, then the saved team for games without either roster (D-041).
export function homeTeamIn<T extends Named>(teams: readonly T[], savedTeamId: string | null | undefined): T | undefined {
  return cloud9In(teams) ?? cloud9GcIn(teams) ?? teams.find(team => team.id === savedTeamId);
}
