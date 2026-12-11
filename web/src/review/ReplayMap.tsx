import { useCallback, useMemo } from "react";
import { getRound } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { getMapByName, MapView } from "../map";
import type { BoardBox, MapLayer } from "../map";
import { replayTime } from "./roundClock";

interface ReplayMapProps {
  game: components["schemas"]["Game"];
  round?: components["schemas"]["Round"];
  seconds: number;
  blueTeamId?: string;
  children?: MapLayer;
  /** Only this part of the map (a snapshot of a box on it). */
  region?: BoardBox;
}

const emptyTimeline: components["schemas"]["Timeline"] = {
  game_id: "", round_number: 0, players: [], events: [], missing: {},
};
const emptyTime = "1970-01-01T00:00:00Z";

export function ReplayMap({ game, round, seconds, blueTeamId, children, region }: ReplayMapProps) {
  const number = round?.number;
  const load = useCallback((signal: AbortSignal) =>
    number === undefined ? Promise.resolve(null) : getRound(game.id, number, signal), [game.id, number]);
  const { loading, error, data } = useApi(load);
  const noPositions = useMemo(
    () => data !== null && !data.players?.some(player => player.position !== null),
    [data],
  );

  const at = replayTime(round?.started_at ?? null, seconds);
  const map = getMapByName(game.map);
  const showPlayers = Boolean(at && blueTeamId && data && !noPositions);
  const hasNotices = !round || loading || error || !at || !blueTeamId || !map || noPositions;
  return (
    <div className="review-map-content">
      {map && <MapView mapName={game.map} timeline={data ?? emptyTimeline} at={at ?? emptyTime}
        coachTeamId={blueTeamId ?? ""} showPlayers={showPlayers} region={region}>{children}</MapView>}
      {hasNotices && <div className="review-map-notices">
        {!round && <p>No round is available to replay.</p>}
        {round && loading && <p role="status">Loading round {number}...</p>}
        {error && <p role="alert">Could not load round {number}. {error.message}</p>}
        {round && !loading && !at && <p>The start time for this round is unavailable.</p>}
        {round && !loading && !blueTeamId && <p>The teams for this round are unknown.</p>}
        {!map && <p>{game.map ? `Map unavailable for ${game.map}.` : "Map name unavailable."}</p>}
        {noPositions && <p>No player positions for this round.</p>}
      </div>}
    </div>
  );
}
