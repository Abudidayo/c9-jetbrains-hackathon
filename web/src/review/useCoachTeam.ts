import { homeTeamIn } from "../teams/cloud9";
import { getMyTeam, isNothingSaved } from "../api/client";
import type { components } from "../api/schema";
import { useRetryableApi } from "../games/useRetryableApi";

export type TeamColours = ReadonlyMap<string, "coach" | "opponent">;

export function useCoachTeam(teams: components["schemas"]["Team"][]) {
  const { data, loading, error, retry } = useRetryableApi(getMyTeam);
  // Cloud9 in this build (D-041), otherwise the saved team. A game without either has no team of the coach's, but the
  // first team still takes the coach's colour so the game has two colours.
  const homeTeam = homeTeamIn(teams, data?.team_id);
  const blueTeam = homeTeam ?? teams[0];
  const colours: TeamColours = new Map(teams.map((team) => [
    team.id, team.id === blueTeam?.id ? "coach" : "opponent",
  ]));
  return { colours, blueTeamId: blueTeam?.id, homeTeamId: homeTeam?.id, loading, error: isNothingSaved(error) ? null : error, retry };
}
