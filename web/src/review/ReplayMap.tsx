import { useCallback } from "react";
import { getRound } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { MapView } from "../map";

interface ReplayMapProps {
  game: components["schemas"]["Game"];
  round: components["schemas"]["Round"];
  seconds: number;
  blueTeamId?: string;
}

export function ReplayMap({ game, round, seconds, blueTeamId }: ReplayMapProps) {
  const load = useCallback((signal: AbortSignal) => getRound(game.id, round.number, signal), [game.id, round.number]);
  const { loading, error, data } = useApi(load);

  if (loading) return <p role="status">Loading round {round.number}...</p>;
  if (error) return <p role="alert">Could not load round {round.number}. {error.message}</p>;
  if (!round.started_at) return <p>The start time for this round is unavailable.</p>;
  if (!blueTeamId) return <p>The teams for this round are unknown.</p>;

  // The slider moves in whole seconds. Keep the service's original subsecond precision.
  const fraction = round.started_at.match(/\.\d+/)?.[0] ?? "";
  const at = new Date(Date.parse(round.started_at) + seconds * 1000).toISOString().replace(/\.\d{3}Z$/, `${fraction}Z`);
  return <MapView mapName={game.map} timeline={data} at={at} coachTeamId={blueTeamId} />;
}
