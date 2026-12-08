import { useCallback, useMemo } from "react";
import { getRound } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { getMapByName, MapView } from "../map";
import { replayTime } from "./roundClock";

interface ReplayMapProps {
  game: components["schemas"]["Game"];
  round: components["schemas"]["Round"];
  seconds: number;
  blueTeamId?: string;
}

export function ReplayMap({ game, round, seconds, blueTeamId }: ReplayMapProps) {
  const load = useCallback((signal: AbortSignal) => getRound(game.id, round.number, signal), [game.id, round.number]);
  const { loading, error, data } = useApi(load);
  const noPositions = useMemo(
    () => data !== null && !data.players?.some(player => player.position !== null),
    [data],
  );

  if (loading) return <p role="status">Loading round {round.number}...</p>;
  const at = replayTime(round.started_at, seconds);
  const map = getMapByName(game.map);
  if (error || !at || !blueTeamId || !map || noPositions) {
    return (
      <div className="p-3">
        {error && <p role="alert">Could not load round {round.number}. {error.message}</p>}
        {!at && <p>The start time for this round is unavailable.</p>}
        {!blueTeamId && <p>The teams for this round are unknown.</p>}
        {!map && <p>{game.map ? `Map unavailable for ${game.map}.` : "Map name unavailable."}</p>}
        {noPositions && <p>No player positions for this round.</p>}
      </div>
    );
  }
  return <MapView mapName={game.map} timeline={data} at={at} coachTeamId={blueTeamId} />;
}
