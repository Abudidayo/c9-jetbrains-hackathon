import { getMyTeam, isNothingSaved } from "../api/client";

export async function readTeamChoice(signal: AbortSignal) {
  try {
    return await getMyTeam(signal);
  } catch (error) {
    if (isNothingSaved(error)) return null;
    throw error;
  }
}
