import { ApiError, getMyTeam } from "../api/client";
import { useApi } from "../api/useApi";

export function useCoachTeam(firstTeamId?: string) {
  const { data, error } = useApi(getMyTeam);
  if (error instanceof ApiError && error.status === 404) {
    return { blueTeamId: firstTeamId, error: null };
  }
  return { blueTeamId: data?.team_id, error };
}
