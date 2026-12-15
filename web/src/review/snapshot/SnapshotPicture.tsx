import { useCallback, useContext, useMemo, type CSSProperties, type ReactNode } from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import { getEconomy, getGameDuels, getGameHeatmap, getGameUtility, getHeatmap, getRound } from "../../api/client";
import type { components } from "../../api/schema";
import { timestampMicros } from "../../api/timestamps";
import { getMapByName, mapImageUrl, MapView } from "../../map";
import { AppearanceContext } from "../../map/appearance";
import { emptyFrame, indexRound } from "../../map/frame";
import { mapProjection, type MapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import { StillDrawings } from "../draw/CoachDrawings";
import { leftOutMayHold, noTeamNote, thinPicture } from "../heatmap/heatDrawing";
import { HeatMini } from "../heatmap/HeatmapPanel";
import { HeatSpots } from "../heatmap/HeatSpots";
import { drawnSpots, heatMapWords, isThin, miniFacts, miniPictures, miniSummary, shownOf } from "../heatmap/shown";
import { ReplayMap } from "../ReplayMap";
import { roundDuration } from "../roundClock";
import { buildDuelsGrid } from "../stats/duelsGrid";
import { DuelCard } from "../stats/DuelsView";
import { TeamBlock } from "../stats/EconomyView";
import { shownPair, type StatsMapState } from "../stats/shownPair";
import { StatsMap, type ReadRound } from "../stats/StatsMap";
import type { TeamColours } from "../useCoachTeam";
import { UtilityMap } from "../utility/UtilityMap";
import { placeKey, placeOfUse } from "../utility/useUtilityState";
import {
  filtersText, placeCountLabel, placeLabel, playerName as utilityPlayerName, plural, usedText, utilityNotes,
} from "../utility/utilityText";
import { utilityView } from "../utility/utilityView";
import { keptAnswer, usePictureData, type PictureCache } from "./pictureData";
import { SnapshotContext } from "./snapshotParts";
import { boxOf, readSnapshotDrawings, type HeatChoice, type MapSnapshotView, type SnapshotView } from "./snapshotView";

type GameDetail = components["schemas"]["GameDetail"];
type HeatStats = components["schemas"]["HeatStats"];

export interface PictureGame {
  detail: GameDetail;
  coachTeamId: string | undefined;
  colours: TeamColours;
  /** The answers already asked for on this visit to the review. */
  cache: PictureCache;
}

const emptyTimeline: components["schemas"]["Timeline"] = { game_id: "", round_number: 0, players: [], events: [], missing: {} };
const emptyTime = "1970-01-01T00:00:00Z";
const noLoad = () => Promise.resolve(null);
// The tallest a map picture is drawn, as on the prototype.
const MAP_HEIGHT = 260;

const roundKey = (gameId: string, round: number | string) => `round|${gameId}|${round}`;

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

function Missing({ children }: { children: ReactNode }) {
  return <p className="snapshot-missing">{children}</p>;
}

/** Says why the data behind a picture is not drawn: on its way, or not loaded. */
function Waiting({ error, what }: { error: Error | null; what: string }) {
  return error
    ? <Missing>Could not load {what}. {error.message}</Missing>
    : <LoadingPlaceholder label={`Loading ${what}...`} variant="rows" />;
}

/** The map turned the way the coach's review shows it, as every map picture is drawn. */
function useProjection(mapName: string | null) {
  const map = getMapByName(mapName);
  const { viewFrom } = useContext(AppearanceContext);
  return useMemo(() => map && mapProjection(map, viewFrom), [map, viewFrom]);
}

/** The box saved, as wide as it can be up to the picture's height, at the box's own shape. */
function MapFrame({ mapName, view, children }: {
  mapName: string | null; view: MapSnapshotView;
  children: (box: ReturnType<typeof boxOf> | undefined) => ReactNode;
}) {
  const projection = useProjection(mapName);
  const box = view.region && projection ? boxOf(view.region, projection) : undefined;
  const ratio = box ? box.width / box.height : 1;
  return (
    <div className="snapshot-map" data-whole={view.region ? undefined : ""}>
      <div className="snapshot-map-frame"
        style={{ "--ratio": ratio, width: `min(100%, ${MAP_HEIGHT * ratio}px)` } as CSSProperties}>
        {children(box)}
      </div>
    </div>
  );
}

function ReplayPicture({ view, game }: { view: Extract<SnapshotView, { kind: "replay_map" }>; game: PictureGame }) {
  const gameId = game.detail.game.id;
  const round = game.detail.rounds?.find((item) => item.number === view.round_number);
  const duration = roundDuration(round?.started_at, round?.ended_at);
  const seconds = duration === null ? view.seconds : Math.min(view.seconds, duration);
  const start = round?.started_at ? timestampMicros(round.started_at) : NaN;
  const request = usePictureData(game.cache, roundKey(gameId, round?.number ?? ""),
    () => round ? getRound(gameId, round.number) : noLoad());
  const frameAt = useMemo(() => request.data ? indexRound(request.data) : null, [request.data]);
  const frame = frameAt && Number.isFinite(start) ? frameAt(start + Math.round(seconds * 1_000_000)) : emptyFrame;
  const drawings = readSnapshotDrawings(view);
  if (!round) return <Missing>Round {view.round_number} is not in this game's record.</Missing>;
  return (
    <MapFrame mapName={game.detail.game.map} view={view}>
      {(box) => (
        <ReplayMap game={game.detail.game} round={round} blueTeamId={game.coachTeamId} region={box}
          frame={frame} frameAt={frameAt} start={start} seconds={seconds} glide={false} request={request}>
          {(projection) => <StillDrawings drawings={drawings} view={projection} />}
        </ReplayMap>
      )}
    </MapFrame>
  );
}

/**
 * The map beside the Stats tab, drawn again from the fights and the rounds: a Duels cell's fights, or every kill in a
 * round on Economy, each where the two players were when it happened.
 */
function StatsPicture({ view, game }: { view: Extract<SnapshotView, { kind: "stats_map" }>; game: PictureGame }) {
  const { detail, coachTeamId } = game;
  const gameId = detail.game.id;
  const economy = view.stats === "economy";
  const round = economy ? detail.rounds?.find((item) => item.number === view.moment?.round_number) : undefined;
  // Each answer is asked for only by the view that needs it. The other one waits under a key of its own, so it never
  // stands in, empty, for the answer another picture needs.
  const duels = usePictureData(game.cache, economy ? "nothing" : `duels|${gameId}`,
    () => economy ? noLoad() : getGameDuels(gameId));
  const request = usePictureData(game.cache, round ? roundKey(gameId, round.number) : "nothing",
    () => round ? getRound(gameId, round.number) : noLoad());
  const readRound = useCallback<ReadRound>(
    (number) => keptAnswer(game.cache, roundKey(gameId, number), () => getRound(gameId, number)), [game.cache, gameId]);
  const opponentTeamId = detail.game.teams.find((team) => team.id !== coachTeamId)?.id;
  const pair = view.pair ? { row: view.pair.row_player_id, col: view.pair.col_player_id } : undefined;
  const state: StatsMapState = {
    view: economy ? "Economy" : "Duels", openPair: pair, pointedPair: undefined,
    duels: { data: duels.data ?? null },
  };
  const drawings = readSnapshotDrawings(view);
  if (economy && !round) {
    return <Missing>{view.moment ? `Round ${view.moment.round_number} is not in this game's record.` : "No round was kept with this snapshot."}</Missing>;
  }
  if (!economy) {
    if (!duels.data) return <Waiting error={duels.error} what="the fights" />;
    if (!coachTeamId || !opponentTeamId) return <Missing>Both teams are needed to show fights.</Missing>;
    if (!shownPair(state, detail.game, detail.rounds, coachTeamId, opponentTeamId)) {
      return <Missing>These two players are not in this game's fights any more.</Missing>;
    }
  }
  return (
    <MapFrame mapName={detail.game.map} view={view}>
      {(box) => (
        <StatsMap game={detail.game} rounds={detail.rounds} coachTeamId={coachTeamId} opponentTeamId={opponentTeamId}
          state={state} round={round} request={request} region={box} readRound={readRound}>
          {(projection) => <StillDrawings drawings={drawings} view={projection} />}
        </StatsMap>
      )}
    </MapFrame>
  );
}

function UtilityPicture({ view, game }: { view: Extract<SnapshotView, { kind: "utility_map" }>; game: PictureGame }) {
  const { detail } = game;
  const { side, part } = view.utility;
  const gameId = detail.game.id;
  const answer = usePictureData(game.cache, `utility|${gameId}|${side ?? ""}|${part ?? ""}`, () => getGameUtility(gameId, { side, part }));
  const drawings = readSnapshotDrawings(view);
  if (!answer.data) return <Waiting error={answer.error} what="the ability uses" />;
  const choice = view.utility;
  const state = {
    teamId: choice.team_id ?? undefined,
    player: choice.player_id ? { playerId: choice.player_id, agent: choice.agent } : undefined,
    abilityId: choice.ability_id ?? undefined,
    keptPlace: choice.place ?? undefined,
    pointedPlace: undefined,
    shown: answer.data,
    stale: false,
  };
  const coachTeam = detail.game.teams.find((team) => team.id === game.coachTeamId);
  const opponentTeam = detail.game.teams.find((team) => team.id !== game.coachTeamId);
  const shown = utilityView(answer.data, state, opponentTeam?.id ?? coachTeam?.id);
  // A player or ability no longer in the record is said, never swapped for another one.
  if (shown.playerNotFound || shown.abilityNotFound || (choice.ability_id && !shown.ability)) {
    return <Missing>This player's ability is not in the record of this game any more.</Missing>;
  }
  // What the uses were counted over, in the Utility tab's words, for the side and part the answer was counted for.
  const { side: countedSide, part: countedPart } = answer.data.filters;
  const overall = shown.ability?.row.overall;
  const keptPlace = overall?.places.find((place) => placeKey(place) === shown.keptPlace);
  const counted = overall
    ? `${usedText(utilityPlayerName(shown.player), overall, countedSide, countedPart)}.`
    : `${sentence(filtersText(countedSide, countedPart))}.`;
  const placeLine = keptPlace && overall ? `${placeLabel(keptPlace)}: ${placeCountLabel(keptPlace, overall)}.` : null;
  // Uses recorded without a position are not on the map, so the picture says how many, as the Utility tab does.
  const uses = (shown.ability?.row.uses ?? []).filter((use) => !shown.activePlace || placeOfUse(use) === shown.activePlace);
  const noPosition = uses.filter((use) => !use.cast_position).length;
  const unplacedNote = !noPosition ? null : noPosition === uses.length
    ? `Where ${noPosition === 1 ? "this use was" : `these ${noPosition} uses were`} made was not recorded.`
    : `${plural(noPosition, "use")} with no recorded position ${noPosition === 1 ? "is" : "are"} not on the map.`;
  return (
    <>
      <MapFrame mapName={detail.game.map} view={view}>
        {(box) => (
          <>
            <UtilityMap game={detail.game} coachTeam={coachTeam} opponentTeam={opponentTeam} state={state} region={box} still
              watch={() => {}}>
              {(projection) => <StillDrawings drawings={drawings} view={projection} />}
            </UtilityMap>
            {unplacedNote && noPosition === uses.length && <p className="snapshot-map-note">{unplacedNote}</p>}
          </>
        )}
      </MapFrame>
      <Counted lines={[counted, placeLine, noPosition !== uses.length && unplacedNote,
        ...utilityNotes(answer.data, shown, { positions: false })]} />
    </>
  );
}

/** The heat answer a snapshot was taken from: this game, or this game with others, for the filters saved. */
function useHeat(cache: PictureCache, gameId: string, choice: HeatChoice) {
  const ids = [gameId, ...[...choice.other_games].sort()];
  const filters = { side: choice.side, part: choice.part, rounds: choice.rounds ?? undefined };
  const noPicks = choice.rounds !== null && choice.rounds.length === 0;
  const answer = usePictureData<HeatStats | null>(cache, `heat|${JSON.stringify([ids, filters])}`,
    () => noPicks ? Promise.resolve(null) : ids.length === 1 ? getGameHeatmap(gameId, filters) : getHeatmap(ids, filters));
  return { answer, noPicks };
}

function cellSideOf(projection: MapProjection, cellSize: number) {
  const origin = projection.project({ x: 0, y: 0 });
  const edge = projection.project({ x: cellSize, y: 0 });
  return Math.hypot(edge.x - origin.x, edge.y - origin.y);
}

function HeatPicture({ view, game }: { view: Extract<SnapshotView, { kind: "heat_map" }>; game: PictureGame }) {
  const { detail } = game;
  const choice = view.heatmap;
  const { answer, noPicks } = useHeat(game.cache, detail.game.id, choice);
  const art = useMapImage(mapImageUrl(detail.game.map));
  const drawings = readSnapshotDrawings(view);
  const data = answer.data ?? null;
  const teamId = choice.team_id ?? game.coachTeamId;
  const { player_id: playerId, kind } = choice;
  const shown = useMemo(() => shownOf(data, { teamId, playerId, kind }, detail.game.teams),
    [data, teamId, playerId, kind, detail.game.teams]);
  const projection = useProjection(detail.game.map);
  const { layer } = shown;
  const cellSize = data?.grid.cell_size ?? 400;
  const thin = layer ? thinPicture(shown.roundCount, layer.total, layer.unit) : null;
  // The Heatmap tab's own words, so the picture says what it was counted over as the tab does.
  const words = heatMapWords({ data, shown, teamId, kind: choice.kind, side: choice.side });
  const spots = useMemo(() => projection
    ? drawnSpots(layer, choice.kind, cellSize, projection.project, cellSideOf(projection, cellSize), { thin: Boolean(thin) }).spots
    : [], [projection, layer, choice.kind, cellSize, thin]);
  if (noPicks) return <Missing>No rounds were picked for this heat map.</Missing>;
  if (!answer.data) return <Waiting error={answer.error} what="the heat map" />;
  // Nothing drawn is never shown as an empty map: it says why.
  const message = choice.player_id && !shown.player ? "This player is not in the record of these games any more."
    : words.empty ?? (art.status === "failed" ? "Heat needs the map picture." : null);
  return (
    <>
      <MapFrame mapName={detail.game.map} view={view}>
        {(box) => (
          <>
            <MapView mapName={detail.game.map} timeline={emptyTimeline} at={emptyTime} coachTeamId={game.coachTeamId ?? ""}
              showPlayers={false} region={box}
              underlay={(at) => !message && art.image
                ? <HeatSpots layerKey="snapshot" spots={spots} mask={{ href: art.image.src, rotation: at.rotation }} />
                : null}>
              {(at) => <StillDrawings drawings={drawings} view={at} />}
            </MapView>
            {message && <p className="snapshot-map-note">{message}</p>}
            {!message && thin && <p className="snapshot-map-thin">Too few to read much into</p>}
          </>
        )}
      </MapFrame>
      <Counted lines={[!message && words.key, ...words.notes]} />
    </>
  );
}

/** What a map picture was counted over, and what was left out of it, under the picture. */
function Counted({ lines }: { lines: (string | false | null | undefined)[] }) {
  const said = lines.filter((line): line is string => Boolean(line));
  if (!said.length) return null;
  return <div className="snapshot-counted-over">{said.map((line) => <p key={line}>{line}</p>)}</div>;
}

function HeatPlayerPicture({ view, game }: { view: Extract<SnapshotView, { kind: "heat_player" }>; game: PictureGame }) {
  const { detail } = game;
  const choice = view.heatmap;
  const { answer, noPicks } = useHeat(game.cache, detail.game.id, choice);
  const art = useMapImage(mapImageUrl(detail.game.map));
  const map = getMapByName(detail.game.map);
  const projection = useProjection(detail.game.map);
  const teamId = choice.team_id ?? game.coachTeamId;
  const data = answer.data ?? null;
  const players = useMemo(() => data?.teams.find((team) => team.team_id === teamId)?.players ?? [], [data, teamId]);
  const cellSize = data?.grid.cell_size ?? 400;
  // Drawn on the scale of the whole team's small maps, as the coach saw it.
  const mini = useMemo(() => projection
    ? miniPictures(players, choice.kind, cellSize, projection.project, cellSideOf(projection, cellSize))
      .find((item) => item.player.player_id === choice.player_id)
    : undefined, [projection, players, choice.kind, cellSize, choice.player_id]);
  if (noPicks) return <Missing>No rounds were picked for this heat map.</Missing>;
  if (!answer.data) return <Waiting error={answer.error} what="the heat map" />;
  if (!map) return <Missing>{detail.game.map ? `Map unavailable for ${detail.game.map}.` : "Map name unavailable."}</Missing>;
  const player = players.find((item) => item.player_id === choice.player_id);
  if (!player) return <Missing>This player is not in the record of these games any more.</Missing>;
  const noTeam = choice.kind !== "positions" ? noTeamNote(answer.data.unassigned_by_kind, choice.kind, answer.data.game_ids.length > 1) : null;
  const unsure = Boolean(noTeam || leftOutMayHold(answer.data.excluded_rounds, teamId ?? "", choice.kind));
  const thin = isThin(player[choice.kind]);
  // The small map's number with what it was counted over, as the Heatmap tab says it when pointed at.
  const counted = miniFacts(player[choice.kind], unsure).missing ? null
    : sentence(miniSummary({ player, kind: choice.kind, thin, stale: false, unsure }, noTeam?.text ?? null));
  return (
    <div className="snapshot-heat-player heat-mini">
      <HeatMini player={player} kind={choice.kind} spots={mini?.spots ?? []} thin={thin}
        stale={false} unsure={unsure} art={art.image ?? null} view={projection ?? null} layerKey="snapshot" />
      {counted && <p className="snapshot-counted">{counted}</p>}
      {art.status === "failed" && <span className="snapshot-map-note">Heat needs the map picture.</span>}
    </div>
  );
}

function DuelPicture({ view, game }: { view: Extract<SnapshotView, { kind: "duel" }>; game: PictureGame }) {
  const { detail, coachTeamId } = game;
  const gameId = detail.game.id;
  const answer = usePictureData(game.cache, `duels|${gameId}`, () => getGameDuels(gameId));
  const opponent = detail.game.teams.find((team) => team.id !== coachTeamId);
  if (!answer.data) return <Waiting error={answer.error} what="the fights" />;
  if (!coachTeamId || !opponent) return <Missing>Both teams are needed to show fights.</Missing>;
  const grid = buildDuelsGrid(answer.data, detail.rounds, gameId, coachTeamId, opponent.id);
  return <DuelCard grid={grid} rowId={view.row_player_id} colId={view.col_player_id} />;
}

function EconomyPicture({ view, game }: { view: Extract<SnapshotView, { kind: "economy_team" }>; game: PictureGame }) {
  const { detail, colours } = game;
  const gameId = detail.game.id;
  const answer = usePictureData(game.cache, `economy|${gameId}`, () => getEconomy(gameId));
  const team = detail.game.teams.find((item) => item.id === view.team_id);
  if (!answer.data) return <Waiting error={answer.error} what="the economy" />;
  if (!team) return <Missing>This team is not in this game's record.</Missing>;
  if (!answer.data.buys) return <Missing>{answer.data.missing.buys ?? "No round records were available for this game."}</Missing>;
  const buy = answer.data.buys.find((item) => item.round_number === view.round_number && item.team_id === team.id);
  return (
    <TeamBlock entry={{ team, colour: colours.get(team.id) ?? "opponent", buy }} colours={colours}
      round={view.round_number} />
  );
}

function PictureOf({ view, game }: { view: SnapshotView; game: PictureGame }) {
  switch (view.kind) {
    case "replay_map": return <ReplayPicture view={view} game={game} />;
    case "utility_map": return <UtilityPicture view={view} game={game} />;
    case "heat_map": return <HeatPicture view={view} game={game} />;
    case "heat_player": return <HeatPlayerPicture view={view} game={game} />;
    case "duel": return <DuelPicture view={view} game={game} />;
    case "economy_team": return <EconomyPicture view={view} game={game} />;
    case "stats_map": return <StatsPicture view={view} game={game} />;
  }
}

/**
 * A snapshot's picture, drawn again from the match data each time it is shown: nothing counted is kept with the
 * snapshot (DECISIONS D-037). What can no longer be drawn says why, and is never shown as empty or as zero. The
 * picture is only looked at, so nothing in it takes a click or the keyboard.
 */
export function SnapshotPicture({ view, game }: { view: SnapshotView; game: PictureGame }) {
  return (
    <div className="snapshot-picture" data-kind={view.kind} inert>
      <SnapshotContext.Provider value={null}>
        <PictureOf view={view} game={game} />
      </SnapshotContext.Provider>
    </div>
  );
}
