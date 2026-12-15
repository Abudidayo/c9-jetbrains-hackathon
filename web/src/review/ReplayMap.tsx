import { useContext, useMemo } from "react";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import type { components } from "../api/schema";
import { getMapByName, MapView } from "../map";
import type { BoardBox, MapLayer } from "../map";
import { AppearanceContext } from "../map/appearance";
import type { Movement } from "../map/movement";
import type { RoundFrame, Timeline } from "../map/frame";
import { isPlacedFromAfar, isToxicScreen, utilityOriginKey } from "../map/abilities";
import { RecentCasts } from "./RecentCasts";
import { KillLines } from "./KillLines";

type Team = components["schemas"]["Team"];
type Cast = components["schemas"]["Cast"];

interface ReplayMapProps {
  game: components["schemas"]["Game"];
  round?: components["schemas"]["Round"];
  frame: RoundFrame;
  frameAt: ((at: string | number, movement?: Movement) => RoundFrame) | null;
  /** The round's start in microseconds, or NaN when it isn't known. */
  start: number;
  seconds: number;
  glide: boolean;
  request: { data: Timeline | null; loading: boolean; error: Error | null };
  blueTeamId?: string;
  children?: MapLayer;
  /** Only this part of the map (a snapshot of a box on it). */
  region?: BoardBox;
}

const teamName = (team?: Team) => team?.name?.trim() || "Team unknown";

export function ReplayMap({ game, round, frame, frameAt, start, seconds, glide, request, blueTeamId, children, region }: ReplayMapProps) {
  const number = round?.number;
  const { loading, error, data } = request;
  const noPositions = useMemo(
    () => data !== null && !data.players?.some(player => player.position !== null),
    [data],
  );

  // A picture of a moment can bring a frame worked out for another movement style. It shows the coach's.
  const { movement } = useContext(AppearanceContext);
  const shown = frameAt && Number.isFinite(start) && (frame.movement ?? "smooth") !== movement
    ? { ...frameAt(start + Math.round(seconds * 1_000_000), movement), spike: frame.spike } : frame;
  const map = getMapByName(game.map);
  const hasStart = Number.isFinite(start);
  const showPlayers = Boolean(hasStart && blueTeamId && data && !noPositions);
  const hasNotices = !round || loading || error || !hasStart || !blueTeamId || !map || noPositions;
  // What the round's casts need explained: only the kinds of mark this round draws.
  const casts = useMemo(() => {
    const drawn = (data?.events ?? []).filter((event): event is Cast =>
      event.kind === "cast" && event.time_recorded && Boolean(event.cast_position));
    return {
      any: drawn.length > 0,
      kept: drawn.some(cast => utilityOriginKey(cast.player_id, cast.ability_id, cast.cast_position!) !== undefined),
      aimed: drawn.some(cast => isToxicScreen(cast.ability_id) && cast.cast_direction),
      afar: drawn.some(cast => isPlacedFromAfar(cast.ability_id)),
    };
  }, [data]);
  const key = `Teal: ${teamName(game.teams.find(team => team.id === blueTeamId))}. `
    + `Red: ${teamName(game.teams.find(team => team.id !== blueTeamId))}. X marks a death.`
    + (casts.any ? " Ability tags mark where a player cast, not where it landed." : "");
  const explanations = [
    casts.kept && "Small icons: utility put down where the player stood, kept for the round whether or not it is still up.",
    casts.aimed && "Green arrows estimate the way a Toxic Screen was cast, not how far it reached.",
    casts.afar && "Dashed tags: utility placed from afar, such as Astra's stars or Brimstone's smokes. "
      + "Where it was placed is not in the data.",
  ].filter((note): note is string => Boolean(note));
  return (
    <div className="review-map-content">
      {map && <MapView mapName={game.map} frame={shown} hasSamples={Boolean(data?.players?.length)}
        coachTeamId={blueTeamId ?? ""} showPlayers={showPlayers} glide={glide} region={region}
        notices={showPlayers && <span className="review-map-key">{key}</span>}
        explanations={showPlayers ? explanations : undefined}
        belowPlayers={(view, icons) => showPlayers && data && frameAt && blueTeamId && (
          <KillLines timeline={data} frameAt={frameAt} start={start} seconds={seconds} coachTeamId={blueTeamId}
            view={view} icons={icons} />
        )}>
          {view => <>
            {hasStart && blueTeamId && data &&
              <RecentCasts timeline={data} view={view} start={start} seconds={seconds} coachTeamId={blueTeamId} />}
            {children?.(view)}
          </>}
        </MapView>}
      {hasNotices && <div className="review-map-notices">
        {!round && <p>No round is available to replay.</p>}
        {round && loading && <LoadingPlaceholder variant="line" label={`Loading round ${number}...`} />}
        {error && <p role="alert">Could not load round {number}. {error.message}</p>}
        {round && !loading && !hasStart && <p>The start time for this round is unavailable.</p>}
        {round && !loading && !blueTeamId && <p>The teams for this round are unknown.</p>}
        {!map && <p>{game.map ? `Map unavailable for ${game.map}.` : "Map name unavailable."}</p>}
        {noPositions && <p>No player positions for this round.</p>}
      </div>}
    </div>
  );
}
