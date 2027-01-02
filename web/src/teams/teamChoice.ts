import { useEffect, useEffectEvent } from "react";
import { getMyTeam, isNothingSaved, keepsWorkInTab, saveMyTeam } from "../api/client";
import { useRetryableApi } from "../games/useRetryableApi";

const channelName = "scouter-team-choice";

function openChannel() {
  if (keepsWorkInTab()) return;
  try {
    return new BroadcastChannel(channelName);
  } catch {
    // The saved choice is still available when a page opens without a channel.
  }
}

async function readTeamChoice(signal: AbortSignal) {
  try {
    return await getMyTeam(signal);
  } catch (error) {
    if (isNothingSaved(error)) return null;
    throw error;
  }
}

export function useTeamChoice() {
  const choice = useRetryableApi(readTeamChoice);
  const refresh = useEffectEvent(choice.retry);
  useEffect(() => {
    const channel = openChannel();
    if (!channel) return;
    channel.onmessage = () => refresh();
    return () => channel.close();
  }, []);
  return choice;
}

export async function saveTeamChoice(teamId: string) {
  await saveMyTeam({ team_id: teamId });
  const channel = openChannel();
  if (channel) {
    channel.postMessage(null);
    channel.close();
  }
}
