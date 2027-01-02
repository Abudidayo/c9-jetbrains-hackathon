import { homeTeamIn } from "../teams/cloud9";
import { getMyTeam, isNothingSaved } from "../api/client";
import type { components } from "../api/schema";
import { useRetryableApi } from "../games/useRetryableApi";

export type TeamColours = ReadonlyMap<string, "coach" | "opponent">;

export function useCoachTeam(teams: components["schemas"]["Team"][]) {
  const { data, loading, error, retry } = useRetryableApi(getMyTeam);
  // Cloud9 in this build (D-041), otherwise the saved team, otherwise the first team so the game still has two colours.
  const blueTeam = homeTeamIn(teams, data?.team_id) ?? teams[0];
  const colours: TeamColours = new Map(teams.map((team) => [
    team.id, team.id === blueTeam?.id ? "coach" : "opponent",
  ]));
  return { colours, blueTeamId: blueTeam?.id, loading, error: isNothingSaved(error) ? null : error, retry };
}
