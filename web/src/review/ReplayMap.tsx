import { useContext, useMemo } from "react";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import type { components } from "../api/schema";
import { getMapByName, MapView } from "../map";
import { keyList, keySamples } from "../map/keySamples";
import type { BoardBox, MapKeySlot, MapLayer } from "../map";
import { AppearanceContext } from "../map/appearance";
import type { Movement } from "../map/movement";
import type { RoundFrame, Timeline } from "../map/frame";
import { isPlacedAway, screenDeploys } from "../map/abilities";
import { mapProjection } from "../map/projection";
import { marksInPicture } from "./pictureMarks";
import { RecentCasts } from "./RecentCasts";
import { roundDoing } from "./playerDoing";
import { KillLines } from "./KillLines";
import { teamsGap } from "./teamsGap";
import { TurretMarks } from "./turret/TurretMarks";
import { isTurret, TURRET_NOTE, turretPlacements, turretsAt } from "./turret/turrets";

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
  /** The live map's key goes here (the Appearance menu's Map key), so the map takes the room above it. Without it, as
   *  in a snapshot picture, the key is a line on the map. */
  keySlot?: MapKeySlot;
}

const teamName = (team?: Team) => team?.name?.trim() || "Team unknown";

export function ReplayMap({ game, round, frame, frameAt, start, seconds, glide, request, blueTeamId, children, region,
  keySlot }: ReplayMapProps) {
  const number = round?.number;
  const { loading, error, data } = request;
  const noPositions = useMemo(
    () => data !== null && !data.players?.some(player => player.position !== null),
    [data],
  );

  // A picture of a moment can bring a frame worked out for another movement style. It shows the coach's.
  const { movement, viewFrom } = useContext(AppearanceContext);
  const shown = frameAt && Number.isFinite(start) && (frame.movement ?? "smooth") !== movement
    ? { ...frameAt(start + Math.round(seconds * 1_000_000), movement), spike: frame.spike } : frame;
  const map = getMapByName(game.map);
  const hasStart = Number.isFinite(start);
  const showPlayers = Boolean(hasStart && blueTeamId && data && !noPositions);
  // Loading takes no room of its own, so the map keeps its size while a round loads.
  const hasNotices = !round || error || !hasStart || !blueTeamId || !map || noPositions;
  // Only a positioned dead player draws an X. A kill event alone gives no place.
  // At a shared timestamp Replay shows only the last update for each player.
  const hasDeath = useMemo(() => (data?.players ?? []).some(sample => {
    if (sample.alive !== false || !sample.position) return false;
    if (!frameAt) return true;
    return frameAt(sample.at).players.some(player =>
      player.player_id === sample.player_id && player.alive === false && player.position);
  }), [data, frameAt]);

  // What the round's casts need explained: only the kinds of mark this round draws.
  const casts = useMemo(() => {
    const drawn = (data?.events ?? []).filter((event): event is Cast =>
      event.kind === "cast" && event.time_recorded && !isTurret(event.ability_id) && Boolean(event.cast_position));
    const deployments = data ? [...screenDeploys(data)] : [];
    return {
      any: drawn.length > 0,
      solid: drawn.some(cast => !isPlacedAway(cast.ability_id)),
      kept: deployments.length > 0,
      aimed: deployments.some(cast => cast.cast_direction),
      afar: drawn.some(cast => isPlacedAway(cast.ability_id)),
    };
  }, [data]);
  // Killjoy's Turrets stay where she stood until her next one or the round's end (D-050).
  const turrets = useMemo(() => data && blueTeamId && hasStart ? turretPlacements(data, blueTeamId, round?.ended_at) : [],
    [data, blueTeamId, hasStart, round?.ended_at]);
  const now = start + Math.round(seconds * 1_000_000);
  // What each player is doing now, for their card on the map: an ability just used, a plant or a defuse.
  const doingAt = useMemo(() => data && roundDoing(data), [data]);
  const doing = useMemo(() => hasStart && doingAt ? doingAt(now) : undefined, [hasStart, doingAt, now]);
  const turretsMissing = turretsAt(turrets, now).filter(turret => !turret.cast.cast_position)
    .map(turret => `No position for ${turret.name}'s Turret`);
  const hasTurretPosition = turrets.some(turret => turret.cast.cast_position);
  // A picture's key explains only the marks it draws, at its moment and in its box.
  const marks = !keySlot && map && hasStart
    ? marksInPicture({ data, frame: shown, now, region, project: mapProjection(map, viewFrom).project, turrets })
    : { ...casts, death: true, turret: hasTurretPosition };
  const key = [
    `Teal: ${teamName(game.teams.find(team => team.id === blueTeamId))}. `
      + `Red: ${teamName(game.teams.find(team => team.id !== blueTeamId))}.`,
    marks.death && "X: death.",
    (marks.solid || marks.afar) && "Tags: where cast, not where landed.",
  ].filter((line): line is string => Boolean(line));
  const explanations = [
    marks.kept && "Small icons: where a Toxic Screen was sent out from, kept for the round whether or not it is still up.",
    marks.aimed && "Green arrows show possible Toxic Screen reach (up to 60 m), cut off at the map edge. "
      + "It may have been sent shorter; where the wall ended is not in the data.",
    marks.afar && "Dashed tags: utility placed away from the player, from afar or at a spot they aimed at, such as "
      + "Astra's stars, Brimstone's smokes or a Trapwire. Where it was placed is not in the data.",
    marks.turret && TURRET_NOTE,
  ].filter((note): note is string => Boolean(note));
  // The Map key in the Appearance menu: a drawing of each mark this round shows and a few words, so only the kinds of
  // mark on the map are listed. What needs more words is in the hover title.
  const keyEntries = keyList([
    { id: "coach", sample: keySamples.team("coach"), label: teamName(game.teams.find(team => team.id === blueTeamId)),
      title: "Your team" },
    { id: "opponent", sample: keySamples.team("opponent"), label: teamName(game.teams.find(team => team.id !== blueTeamId)),
      title: "The other team" },
    showPlayers && hasDeath && { id: "death", sample: keySamples.death, label: "Death" },
    casts.solid && { id: "cast", sample: keySamples.tag(false), label: "Cast from here, not landing",
      title: "A tag marks where the player cast the ability, not where it landed." },
    casts.afar && { id: "afar", sample: keySamples.tag(true), label: "Placed from afar, spot unknown",
      title: "Utility placed away from the player, from afar or at a spot they aimed at, such as Astra's stars, "
        + "Brimstone's smokes or a Trapwire. Where it was placed is not in the data." },
    casts.kept && { id: "kept", sample: keySamples.sentFrom, label: "Toxic Screen sent from here",
      title: "Where a Toxic Screen was sent out from, kept for the round whether or not it is still up." },
    hasTurretPosition && { id: "turret", sample: keySamples.turret, label: "Turret cast and facing", title: TURRET_NOTE },
    casts.aimed && { id: "aimed", sample: keySamples.aim, label: "Screen 60 m max, endpoint unknown",
      title: "Estimated Toxic Screen direction and maximum reach (60 m), clipped at the map edge. Actual endpoint unknown." },
  ]);
  return (
    <div className="review-map-content">
      {map && <MapView mapName={game.map} frame={shown} hasSamples={Boolean(data?.players?.length)}
        coachTeamId={blueTeamId ?? ""} showPlayers={showPlayers} glide={glide} region={region}
        notices={showPlayers && !keySlot && <span className="review-map-key">{key.join(" ")}</span>}
        explanations={!keySlot ? explanations : undefined} keySlot={keySlot}
        keyEntries={showPlayers || hasTurretPosition || casts.any ? keyEntries : undefined}
        missing={turretsMissing} doing={doing}
        belowPlayers={(view, icons) => <>
          {turrets.length > 0 && <TurretMarks placements={turrets} mapName={game.map} now={now} view={view} icons={icons} region={region} />}
          {showPlayers && data && frameAt && blueTeamId &&
            <KillLines timeline={data} frameAt={frameAt} start={start} seconds={seconds} coachTeamId={blueTeamId}
              view={view} icons={icons} />}
        </>}>
          {view => <>
            {hasStart && blueTeamId && data &&
              <RecentCasts timeline={data} view={view} start={start} seconds={seconds} coachTeamId={blueTeamId} />}
            {children?.(view)}
          </>}
        </MapView>}
      {round && loading && <LoadingPlaceholder variant="line" label={`Loading round ${number}...`}
        className="review-map-loading" />}
      {hasNotices && <div className="review-map-notices">
        {!round && <p>No rounds recorded</p>}
        {error && <p className="form-error" title={error.message}>Round {number} didn't load.</p>}
        {round && !loading && !error && !hasStart && <p>Round start not recorded</p>}
        {round && !loading && !error && !blueTeamId && <p>{teamsGap(game.teams)}</p>}
        {!map && <p>{game.map ? `No map of ${game.map}` : "Map not recorded"}</p>}
        {noPositions && <p>No positions recorded</p>}
      </div>}
    </div>
  );
}
