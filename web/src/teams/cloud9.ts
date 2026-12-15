import { normaliseTeamName } from "./teamLogos";

type Named = { id: string; name: string | null };

// The only place Cloud9 is found by name (D-040). Use the Library's own ID: the invented game and local imports can
// have different IDs.
export function cloud9In<T extends Named>(teams: readonly T[]): T | undefined {
  return teams.find(team => team.id.trim() && normaliseTeamName(team.name ?? "") === "cloud9")
    ?? teams.find(team => team.id.trim() && normaliseTeamName(team.name ?? "") === "c9");
}

// The coach's team among these teams (D-040): Cloud9 when it is one of them, otherwise the saved team when it is one
// of them. Pass the teams of one game to colour that game, so a game without Cloud9 still shows the saved team.
export function homeTeamIn<T extends Named>(teams: readonly T[], savedTeamId: string | null | undefined): T | undefined {
  return cloud9In(teams) ?? teams.find(team => team.id === savedTeamId);
}
