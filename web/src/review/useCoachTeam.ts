import { ApiError, getMyTeam } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";

export type TeamColours = ReadonlyMap<string, "coach" | "opponent">;

export function useCoachTeam(teams: components["schemas"]["Team"][]) {
  const { data, loading, error } = useApi(getMyTeam);
  const blueTeam = teams.find((team) => team.id === data?.team_id) ?? teams[0];
  const colours: TeamColours = new Map(teams.map((team) => [
    team.id, team.id === blueTeam?.id ? "coach" : "opponent",
  ]));
  return { colours, blueTeamId: blueTeam?.id, loading, error: error instanceof ApiError && error.status === 404 ? null : error };
}
