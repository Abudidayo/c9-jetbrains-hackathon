import {
  useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject,
} from "react";
import { LoadingPlaceholder } from "../../LoadingPlaceholder";
import { getEconomy, getGameDuels, getGameHeatmap, getGameUtility, getHeatmap, getRound } from "../../api/client";
import type { components } from "../../api/schema";
import { timestampMicros } from "../../api/timestamps";
import { getMapByName, mapImageUrl, MapView } from "../../map";
import { AppearanceContext } from "../../map/appearance";
import { emptyFrame, indexRound } from "../../map/frame";
import { mapProjection, type MapProjection } from "../../map/projection";
import { useMapImage } from "../../map/useMapImage";
import { indexAbilityStates } from "../abilityTimers";
import { StillDrawings } from "../draw/CoachDrawings";
import { busiestText, heatTone, leftOutMayHold, noTeamNote, plural as heatPlural, thinPicture } from "../heatmap/heatDrawing";
import { HeatFoot } from "../heatmap/HeatmapMap";
import { EachPlayerList, HeatMini, type EachPlayerState } from "../heatmap/HeatmapPanel";
import { HeatSpots } from "../heatmap/HeatSpots";
import {
  drawnSpots, heatMapWords, isThin, kindNames, miniFacts, miniPictures, miniSummary, partWords, playerName as heatPlayerName,
  shownOf, sideWords,
} from "../heatmap/shown";
import { ReplayMap } from "../ReplayMap";
import { RosterTeam } from "../RoundRoster";
import { roundDuration } from "../roundClock";
import { buildDuelsGrid } from "../stats/duelsGrid";
import { DuelCard, DuelsView } from "../stats/DuelsView";
import { economyTeams } from "../stats/economy";
import { EconomyChart, EconomyCounted, EconomySub, Loadouts, TeamBlock } from "../stats/EconomyView";
import { shownPair, type StatsMapState } from "../stats/shownPair";
import { StatsMap, type ReadRound } from "../stats/StatsMap";
import type { StatsState } from "../stats/useStatsState";
import { teamsGap } from "../teamsGap";
import type { TeamColours } from "../useCoachTeam";
import { UtilityMap } from "../utility/UtilityMap";
import { UtilityChoice as UtilityChoicePanel, UtilityPlaces } from "../utility/UtilityPanel";
import { placeKey, placeOfUse, savedPlaceProblem, utilitySide, type Side, type UtilityState, type UtilityStats } from "../utility/useUtilityState";
import {
  filtersText, placeCountLabel, placeLabel, playerName as utilityPlayerName, plural, usedText, utilityNotes,
} from "../utility/utilityText";
import { utilityView } from "../utility/utilityView";
import { keptAnswer, usePictureData, type PictureCache } from "./pictureData";
import { PictureActionsContext, SnapshotContext } from "./snapshotParts";
import {
  boxOf, isMapView, readSnapshotDrawings, type HeatChoice, type MapSnapshotView, type SnapshotView, type UtilityChoice,
} from "./snapshotView";

type GameDetail = components["schemas"]["GameDetail"];
type HeatStats = components["schemas"]["HeatStats"];

export interface PictureGame {
  detail: GameDetail;
  coachTeamId: string | undefined;
  colours: TeamColours;
  /** The answers already asked for on this visit to the review. */
  cache: PictureCache;
}

const emptyTimeline: components["schemas"]["Timeline"] = { game_id: "", round_number: 0, players: [], events: [], missing: {}, alive: [], star_uses: [] };
const emptyTime = "1970-01-01T00:00:00Z";
const noLoad = () => Promise.resolve(null);
// A panel drawn in a picture is only looked at: what it would do on a click does nothing.
const noop = () => {};
// The tallest a map picture is drawn, as on the prototype.
const MAP_HEIGHT = 260;

const roundKey = (gameId: string, round: number | string) => `round|${gameId}|${round}`;

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

function Missing({ children, title }: { children: ReactNode; title?: string }) {
  return <p className="snapshot-missing" title={title}>{children}</p>;
}

/** Says why the data behind a picture is not drawn: on its way, or not loaded. */
function Waiting({ error, what }: { error: Error | null; what: string }) {
  return error
    ? <p className="snapshot-missing form-error" role="alert">Couldn't load {what}. {error.message}</p>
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
    (signal) => round ? getRound(gameId, round.number, signal) : noLoad());
  const frameAt = useMemo(() => request.data ? indexRound(request.data) : null, [request.data]);
  const frame = frameAt && Number.isFinite(start) ? frameAt(start + Math.round(seconds * 1_000_000)) : emptyFrame;
  const drawings = readSnapshotDrawings(view);
  if (!round) return <Missing>Round {view.round_number} not recorded</Missing>;
  return (
    <MapFrame mapName={game.detail.game.map} view={view}>
      {(box) => (
        <ReplayMap game={game.detail.game} round={round} blueTeamId={game.coachTeamId} region={box}
          frame={frame} frameAt={frameAt} start={start} seconds={seconds} glide={false} request={request}>
          {(projection) => <StillDrawings drawings={drawings} view={projection} mapName={game.detail.game.map} picture />}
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
    (signal) => economy ? noLoad() : getGameDuels(gameId, signal));
  const request = usePictureData(game.cache, round ? roundKey(gameId, round.number) : "nothing",
    (signal) => round ? getRound(gameId, round.number, signal) : noLoad());
  const readRound = useCallback<ReadRound>(
    (number) => keptAnswer(game.cache, roundKey(gameId, number), (signal) => getRound(gameId, number, signal)), [game.cache, gameId]);
  const opponentTeamId = detail.game.teams.find((team) => team.id !== coachTeamId)?.id;
  const pair = view.pair ? { row: view.pair.row_player_id, col: view.pair.col_player_id } : undefined;
  const state: StatsMapState = {
    view: economy ? "Economy" : "Duels", openPair: pair, pointedPair: undefined,
    duels: { data: duels.data ?? null },
  };
  const drawings = readSnapshotDrawings(view);
  if (economy && !round) {
    return <Missing>{view.moment ? `Round ${view.moment.round_number} not recorded` : "No round kept"}</Missing>;
  }
  if (!economy) {
    if (!duels.data) return <Waiting error={duels.error} what="the fights" />;
    if (!coachTeamId || !opponentTeamId) return <Missing>{teamsGap(detail.game.teams)}</Missing>;
    if (!shownPair(state, detail.game, detail.rounds, coachTeamId, opponentTeamId)) {
      return <Missing>Players not in the fights</Missing>;
    }
  }
  return (
    <MapFrame mapName={detail.game.map} view={view}>
      {(box) => (
        <StatsMap game={detail.game} rounds={detail.rounds} coachTeamId={coachTeamId} opponentTeamId={opponentTeamId}
          state={state} round={round} request={request} region={box} readRound={readRound}>
          {(projection) => <StillDrawings drawings={drawings} view={projection} mapName={detail.game.map} picture />}
        </StatsMap>
      )}
    </MapFrame>
  );
}

/** The Utility tab as a snapshot saved it, read-only: its choices, and the answer for its side and part. */
function readOnlyUtility(choice: UtilityChoice, side: Side, data: UtilityStats): UtilityState {
  return {
    side, setSide: noop, part: choice.part, setPart: noop,
    teamId: choice.team_id ?? undefined, setTeamId: noop,
    player: choice.player_id ? { playerId: choice.player_id, agent: choice.agent } : undefined, setPlayer: noop,
    abilityId: choice.ability_id ?? undefined, setAbilityId: noop, keepChoices: noop,
    keptPlace: choice.place ?? undefined, setKeptPlace: noop, pointedPlace: undefined, setPointedPlace: noop,
    stats: { loading: false, error: null, data }, shown: data, stale: false, restore: noop,
  };
}

/** The ability uses a Utility snapshot was taken from, and what the Utility tab shows for its choices. */
function useUtilityPicture(choice: UtilityChoice, game: PictureGame) {
  const { detail } = game;
  const { part } = choice;
  const gameId = detail.game.id;
  const coachTeam = detail.game.teams.find((team) => team.id === game.coachTeamId);
  const opponentTeam = detail.game.teams.find((team) => team.id !== game.coachTeamId);
  const firstTeamId = opponentTeam?.id ?? coachTeam?.id;
  const side = utilitySide(choice.side, detail.rounds, choice.team_id ?? firstTeamId);
  const key = `utility|${gameId}|${side}|${part ?? ""}`;
  const answer = usePictureData(game.cache, key, (signal) => getGameUtility(gameId, { side, part }, signal));
  const state = answer.data ? readOnlyUtility(choice, side, answer.data) : null;
  const shown = state && answer.data ? utilityView(answer.data, state, firstTeamId) : null;
  // A player or ability no longer in the record is said, never swapped for another one.
  const problem = answer.data && savedPlaceProblem(choice, answer.data, firstTeamId);
  const gone = problem ?? (shown && (shown.playerNotFound || shown.abilityNotFound || (choice.ability_id && !shown.ability))
    ? GONE_ABILITY : null);
  return { answer, state, shown, gone, coachTeam, opponentTeam };
}

const GONE_ABILITY = "Ability no longer recorded";

function UtilityPicture({ view, game }: { view: Extract<SnapshotView, { kind: "utility_map" }>; game: PictureGame }) {
  const { detail } = game;
  const { answer, state, shown, gone, coachTeam, opponentTeam } = useUtilityPicture(view.utility, game);
  const drawings = readSnapshotDrawings(view);
  if (!answer.data || !state || !shown) return <Waiting error={answer.error} what="the ability uses" />;
  if (gone) return <Missing>{gone}</Missing>;
  // What the uses were counted over, in the Utility tab's words, for the side and part the answer was counted for.
  const { side: countedSide, part: countedPart } = answer.data.filters;
  const overall = shown.ability?.row.overall;
  const keptPlace = overall?.places.find((place) => placeKey(place) === shown.keptPlace);
  const counted = overall
    ? `${usedText(utilityPlayerName(shown.player), overall, countedSide, countedPart, shown.sideUnknown)}.`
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
              {(projection) => <StillDrawings drawings={drawings} view={projection} mapName={detail.game.map} picture />}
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
    (signal) => noPicks ? Promise.resolve(null)
      : ids.length === 1 ? getGameHeatmap(gameId, filters, signal) : getHeatmap(ids, filters, signal));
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
  // The size of a square comes with the answer. With no answer there is nothing to draw.
  const cellSize = data?.grid.cell_size ?? null;
  const thin = layer ? thinPicture(layer.counted_over.round_count, layer.total, layer.unit) : null;
  // The Heatmap tab's own words, so the picture says what it was counted over as the tab does.
  const words = heatMapWords({ data, shown, teamId, kind: choice.kind, side: choice.side });
  const spots = useMemo(() => projection && cellSize !== null
    ? drawnSpots(layer, choice.kind, cellSize, projection.project, cellSideOf(projection, cellSize), { thin: Boolean(thin) }).spots
    : [], [projection, layer, choice.kind, cellSize, thin]);
  if (noPicks) return <Missing>No rounds picked</Missing>;
  if (!answer.data) return <Waiting error={answer.error} what="the heat map" />;
  // Nothing drawn is never shown as an empty map: it says why.
  const empty = choice.player_id && !shown.player ? "Player not recorded" : words.empty;
  const pictureMissing = !empty && art.status === "failed";
  const message = empty ?? (pictureMissing ? "Map picture missing" : null);
  return (
    <>
      <MapFrame mapName={detail.game.map} view={view}>
        {(box) => (
          <>
            <MapView mapName={detail.game.map} timeline={emptyTimeline} at={emptyTime} coachTeamId={game.coachTeamId ?? ""}
              showPlayers={false} region={box}
              underlay={(at) => !message && art.image
                ? <HeatSpots layerKey="snapshot" tone={heatTone(teamId ? game.colours.get(teamId) : undefined)} spots={spots} mask={{ href: art.image.src, rotation: at.rotation }} />
                : null}>
              {(at) => <StillDrawings drawings={drawings} view={at} mapName={detail.game.map} picture />}
            </MapView>
            {message && <p className={`snapshot-map-note${pictureMissing ? " form-error" : ""}`}>{message}</p>}
          </>
        )}
      </MapFrame>
      {/* A thin picture carries no badge over it (D-035). The tab's plain warning is said under it instead. */}
      <Counted lines={[!message && words.key, !message && thin, ...words.notes]} />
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
  // The size of a square comes with the answer. With no answer there is nothing to draw.
  const cellSize = data?.grid.cell_size ?? null;
  // Drawn on the scale of the whole team's small maps, as the coach saw it.
  const mini = useMemo(() => projection && cellSize !== null
    ? miniPictures(players, choice.kind, cellSize, projection.project, cellSideOf(projection, cellSize))
      .find((item) => item.player.player_id === choice.player_id)
    : undefined, [projection, players, choice.kind, cellSize, choice.player_id]);
  if (noPicks) return <Missing>No rounds picked</Missing>;
  if (!answer.data) return <Waiting error={answer.error} what="the heat map" />;
  if (!map) return <Missing>{detail.game.map ? `No map of ${detail.game.map}` : "Map not recorded"}</Missing>;
  const player = players.find((item) => item.player_id === choice.player_id);
  if (!player) return <Missing>Player not recorded</Missing>;
  const noTeam = choice.kind !== "positions" ? noTeamNote(answer.data.unassigned_by_kind, choice.kind, answer.data.game_ids.length > 1) : null;
  const unsure = Boolean(noTeam || leftOutMayHold(answer.data.excluded_rounds, teamId ?? "", choice.kind));
  const thin = isThin(player[choice.kind]);
  // The small map's number with what it was counted over, as the Heatmap tab says it when pointed at.
  const counted = miniFacts(player[choice.kind], unsure).missing ? null
    : sentence(miniSummary({ player, kind: choice.kind, thin, stale: false, unsure }, noTeam?.text ?? null));
  return (
    <div className="snapshot-heat-player heat-mini">
      <HeatMini player={player} kind={choice.kind} spots={mini?.spots ?? []} thin={thin}
        stale={false} unsure={unsure} art={art.image ?? null} view={projection ?? null} layerKey="snapshot"
        tone={heatTone(teamId ? game.colours.get(teamId) : undefined)} />
      {counted && <p className="snapshot-counted">{counted}</p>}
      {art.status === "failed" && <span className="snapshot-map-note form-error">Map picture missing</span>}
    </div>
  );
}

function DuelPicture({ view, game }: { view: Extract<SnapshotView, { kind: "duel" }>; game: PictureGame }) {
  const { detail, coachTeamId } = game;
  const gameId = detail.game.id;
  const answer = usePictureData(game.cache, `duels|${gameId}`, (signal) => getGameDuels(gameId, signal));
  const opponent = detail.game.teams.find((team) => team.id !== coachTeamId);
  if (!answer.data) return <Waiting error={answer.error} what="the fights" />;
  if (!coachTeamId || !opponent) return <Missing>{teamsGap(detail.game.teams)}</Missing>;
  const grid = buildDuelsGrid(answer.data, detail.rounds, gameId, coachTeamId, opponent.id);
  return <DuelCard grid={grid} rowId={view.row_player_id} colId={view.col_player_id} />;
}

function EconomyPicture({ view, game }: { view: Extract<SnapshotView, { kind: "economy_team" }>; game: PictureGame }) {
  const { detail, colours } = game;
  const gameId = detail.game.id;
  const answer = usePictureData(game.cache, `economy|${gameId}`, (signal) => getEconomy(gameId, signal));
  const team = detail.game.teams.find((item) => item.id === view.team_id);
  if (!answer.data) return <Waiting error={answer.error} what="the economy" />;
  if (!team) return <Missing>Team not recorded</Missing>;
  if (!answer.data.buys) return <Missing>{answer.data.missing.buys ?? "Rounds not recorded"}</Missing>;
  const buy = answer.data.buys.find((item) => item.round_number === view.round_number && item.team_id === team.id);
  return (
    <>
      {/* In the Economy view's look, as the block is there, so the team's name keeps its colour. */}
      <div className="stats-panel economy-view snapshot-panel">
        <TeamBlock entry={{ team, colour: colours.get(team.id) ?? "opponent", buy }} colours={colours}
          round={view.round_number} />
      </div>
      <EconomyCounted economy={answer.data} />
    </>
  );
}

/** The Utility panel's choice of team, player and ability, drawn by the panel's own code. */
function UtilityChoicePicture({ view, game }: { view: Extract<SnapshotView, { kind: "utility_choice" }>; game: PictureGame }) {
  const { answer, state, shown, gone, coachTeam, opponentTeam } = useUtilityPicture(view.utility, game);
  if (!answer.data || !state || !shown) return <Waiting error={answer.error} what="the ability uses" />;
  if (gone) return <Missing>{gone}</Missing>;
  return (
    <div className="utility-panel snapshot-panel">
      <UtilityChoicePanel coachTeam={coachTeam} opponentTeam={opponentTeam} state={state} view={shown} />
    </div>
  );
}

/** The Utility panel's ability with its places and uses, drawn by the panel's own code. */
function UtilityPlacesPicture({ view, game }: { view: Extract<SnapshotView, { kind: "utility_places" }>; game: PictureGame }) {
  const { answer, state, shown, gone } = useUtilityPicture(view.utility, game);
  if (!answer.data || !state || !shown) return <Waiting error={answer.error} what="the ability uses" />;
  if (gone) return <Missing>{gone}</Missing>;
  if (!shown.players.length) return <Missing>No players recorded</Missing>;
  return (
    <div className="utility-panel snapshot-panel">
      <UtilityPlaces stats={answer.data} view={shown} state={state} watch={noop} />
    </div>
  );
}

/** The Stats tab as a snapshot shows it: one view, read-only, with the answers given. */
function readOnlyStats(view: StatsState["view"], duels: StatsState["duels"]): StatsState {
  return {
    view, setView: noop, openPair: undefined, setOpenPair: noop, pointedPair: undefined, setPointedPair: noop,
    duels, economy: { loading: true, error: null, data: null },
  };
}

/** The whole Duels table, drawn by the Duels view's own code, with no cell open. */
function DuelsTablePicture({ game }: { game: PictureGame }) {
  const { detail, coachTeamId } = game;
  const gameId = detail.game.id;
  const answer = usePictureData(game.cache, `duels|${gameId}`, (signal) => getGameDuels(gameId, signal));
  if (!answer.data) return <Waiting error={answer.error} what="the fights" />;
  const coachTeam = detail.game.teams.find((team) => team.id === coachTeamId);
  const opponentTeam = detail.game.teams.find((team) => team.id !== coachTeamId);
  return (
    <div className="stats-panel snapshot-panel">
      <DuelsView gameId={gameId} rounds={detail.rounds} coachTeam={coachTeam} opponentTeam={opponentTeam}
        selectedRound={undefined} selectRound={noop} watch={noop}
        state={readOnlyStats("Duels", { loading: false, error: null, data: answer.data })} />
    </div>
  );
}

/** The economy a snapshot of the Economy view was taken from, with what is missing from it in words. */
function useEconomyPicture(game: PictureGame) {
  const gameId = game.detail.game.id;
  const answer = usePictureData(game.cache, `economy|${gameId}`, (signal) => getEconomy(gameId, signal));
  const data = answer.data;
  const missing = !data || data.buys?.length ? null : game.detail.rounds?.length
    ? "No buys were recorded for this game." : data.missing.buys ?? "No rounds recorded";
  return { answer, missing };
}

/** The whole Economy chart, drawn by the Economy view's own code, with the round the bar was on chosen. */
function EconomyChartPicture({ view, game }: { view: Extract<SnapshotView, { kind: "economy_chart" }>; game: PictureGame }) {
  const { detail, coachTeamId } = game;
  const { answer, missing } = useEconomyPicture(game);
  if (!answer.data) return <Waiting error={answer.error} what="the economy" />;
  if (missing || !answer.data.buys) return <Missing>{missing}</Missing>;
  const teams = economyTeams(detail.game.teams.find((team) => team.id === coachTeamId),
    detail.game.teams.find((team) => team.id !== coachTeamId));
  if (!teams.length) return <Missing>Teams not recorded</Missing>;
  return (
    // In the Stats panel's look, as the chart is drawn there.
    <div className="stats-panel economy-view snapshot-panel">
      <EconomySub economy={answer.data} />
      <EconomyChart economy={answer.data} buys={answer.data.buys} teams={teams} gameRounds={detail.rounds}
        selectedRound={view.moment?.round_number} selectRound={noop} />
    </div>
  );
}

/** One player's loadout in a round, as their row in "<team> bought" shows it. */
function EconomyPlayerPicture({ view, game }: { view: Extract<SnapshotView, { kind: "economy_player" }>; game: PictureGame }) {
  const { answer, missing } = useEconomyPicture(game);
  const team = game.detail.game.teams.find((item) => item.id === view.team_id);
  if (!answer.data) return <Waiting error={answer.error} what="the economy" />;
  if (!team) return <Missing>Team not recorded</Missing>;
  if (missing || !answer.data.buys) return <Missing>{missing}</Missing>;
  const buy = answer.data.buys.find((item) => item.round_number === view.round_number && item.team_id === team.id);
  const player = buy?.players?.find((item) => item.player_id === view.player_id);
  if (!player) return <Missing>Loadout not recorded</Missing>;
  return (
    <div className="stats-panel economy-view snapshot-panel">
      {/* In the team's colour, as the row is in its team's block. */}
      <div data-team={game.colours.get(team.id) ?? "opponent"}>
        <Loadouts team={team} round={view.round_number} players={[player]} />
      </div>
    </div>
  );
}

/** What a heat snapshot was taken from: the answer, and what it shows for the team and player saved. */
function useHeatPicture(choice: HeatChoice, game: PictureGame) {
  const { detail } = game;
  const { answer, noPicks } = useHeat(game.cache, detail.game.id, choice);
  const data = answer.data ?? null;
  const teamId = choice.team_id ?? game.coachTeamId;
  const { player_id: playerId, kind } = choice;
  const shown = useMemo(() => shownOf(data, { teamId, playerId, kind }, detail.game.teams),
    [data, teamId, playerId, kind, detail.game.teams]);
  return { answer, noPicks, data, teamId, shown };
}

/** What each player's count was counted over: the side and part, and the rounds, said once for the whole list. */
function eachPlayerCounted(players: { counted_over: { round_count: number } }[], choice: HeatChoice, several: boolean) {
  const side = sideWords[choice.side];
  const part = choice.part ? ` ${partWords[choice.part]}` : "";
  const scope = choice.rounds ? "the picked rounds" : several ? "these games" : "this game";
  const counts = new Set(players.map((player) => player.counted_over.round_count));
  const over = counts.size === 1
    ? `over ${heatPlural([...counts][0], choice.rounds ? "picked round" : "round")}${several && !choice.rounds ? " of these games" : ""}`
    : `over the rounds each played in ${scope}`;
  return `Each player's ${kindNames[choice.kind].toLowerCase()} on ${side}${part}, ${over}.`;
}

/**
 * What each player's count was counted over when some players have no record of the layer: a line for each player,
 * so a missing count is said and never shown as nothing.
 */
function perPlayerCounted(players: components["schemas"]["HeatPlayer"][], choice: HeatChoice, several: boolean) {
  const side = sideWords[choice.side];
  const part = choice.part ? ` ${partWords[choice.part]}` : "";
  const scope = several && !choice.rounds ? " of these games" : "";
  const noun = choice.rounds ? "picked round" : "round";
  return [
    `Each player's ${kindNames[choice.kind].toLowerCase()} on ${side}${part}, counted over each player's own rounds:`,
    ...players.map((player) => {
      const layer = player[choice.kind];
      return `${heatPlayerName(player)}: ${layer ? `over ${heatPlural(layer.counted_over.round_count, noun)}${scope}` : "not recorded"}.`;
    }),
  ];
}

/** The Heatmap panel's Each player list, drawn by the panel's own code. */
function HeatPlayersPicture({ view, game }: { view: Extract<SnapshotView, { kind: "heat_players" }>; game: PictureGame }) {
  const choice = view.heatmap;
  const { answer, noPicks, data, teamId, shown } = useHeatPicture(choice, game);
  if (noPicks) return <Missing>No rounds picked</Missing>;
  if (!data) return <Waiting error={answer.error} what="the heat map" />;
  const players = shown.team?.players ?? [];
  if (!players.length) return <Missing>No players recorded</Missing>;
  const state: EachPlayerState = {
    answer: { data, stale: false, loading: false, error: null, waitingForPicks: false, roster: data },
    kind: choice.kind, teamId, playerId: choice.player_id, setPlayerId: noop,
  };
  const layers = players.flatMap((player) => player[choice.kind] ?? []);
  return (
    <>
      <div className="heat-panel snapshot-panel">
        <EachPlayerList game={game.detail.game} state={state} players={players} unit={shown.layer?.unit ?? choice.kind}
          tone={heatTone(teamId ? game.colours.get(teamId) : undefined)} />
      </div>
      <Counted lines={layers.length === players.length
        ? [eachPlayerCounted(layers, choice, data.game_ids.length > 1)]
        : perPlayerCounted(players, choice, data.game_ids.length > 1)} />
    </>
  );
}

/** The Heatmap's key, legend and notes, drawn by the Heatmap's own code for the answer saved. */
function HeatNotesPicture({ view, game }: { view: Extract<SnapshotView, { kind: "heat_notes" }>; game: PictureGame }) {
  const choice = view.heatmap;
  const { answer, noPicks, data, teamId, shown } = useHeatPicture(choice, game);
  const art = useMapImage(mapImageUrl(game.detail.game.map));
  if (noPicks) return <Missing>No rounds picked</Missing>;
  if (!data) return <Waiting error={answer.error} what="the heat map" />;
  if (choice.player_id && !shown.player) return <Missing>Player not recorded</Missing>;
  const words = heatMapWords({ data, shown, teamId, kind: choice.kind, side: choice.side });
  const { layer } = shown;
  const showHeat = Boolean(layer?.total);
  const thin = layer && showHeat ? thinPicture(layer.counted_over.round_count, layer.total, layer.unit) : null;
  const pictureMissing = art.status === "failed";
  const places = showHeat && pictureMissing ? busiestText(layer, getMapByName(game.detail.game.map) ?? null, data.grid.cell_size) : null;
  return (
    <div className="snapshot-heat-notes">
      <p className="heat-key">{showHeat ? words.key : words.empty}</p>
      {thin && <p className="heat-thin">{thin}</p>}
      <div className="heat-foot">
        <HeatFoot data={data} kind={choice.kind} tone={heatTone(teamId ? game.colours.get(teamId) : undefined)} drawHeat={showHeat && Boolean(art.image)} places={places} notes={words.notes} />
      </div>
    </div>
  );
}

/** A team's block of the Replay's round roster at the moment saved, drawn by the roster's own code. */
function RoundTeamPicture({ view, game }: { view: Extract<SnapshotView, { kind: "round_team" }>; game: PictureGame }) {
  const { detail, colours } = game;
  const gameId = detail.game.id;
  const round = detail.rounds?.find((item) => item.number === view.round_number);
  const team = detail.game.teams.find((item) => item.id === view.team_id);
  const duration = roundDuration(round?.started_at, round?.ended_at);
  const seconds = duration === null ? view.seconds : Math.min(view.seconds, duration);
  const start = round?.started_at ? timestampMicros(round.started_at) : NaN;
  const request = usePictureData(game.cache, roundKey(gameId, round?.number ?? ""),
    (signal) => round ? getRound(gameId, round.number, signal) : noLoad());
  const frameAt = useMemo(() => request.data ? indexRound(request.data) : null, [request.data]);
  const time = start + Math.round(seconds * 1_000_000);
  const abilities = useMemo(() => Number.isFinite(time) ? indexAbilityStates(request.data?.abilities)(time) : null,
    [request.data?.abilities, time]);
  if (!round) return <Missing>Round {view.round_number} not recorded</Missing>;
  if (!team) return <Missing>Team not recorded</Missing>;
  if (!request.data) return <Waiting error={request.error} what="the round" />;
  const frame = frameAt && Number.isFinite(time) ? frameAt(time) : emptyFrame;
  const roster = frame.players.filter((player) => player.team_id === team.id);
  const carrier = frame.spike.kind === "carried" ? frame.spike.playerId : null;
  return (
    <div className="review-side snapshot-panel">
      <RosterTeam team={team} round={round} roster={roster} colours={colours} carrier={carrier}
        alive={frame.alive.get(team.id)} stars={frame.stars} loading={false} timers={abilities?.size ? playerId => {
          const states = abilities.get(playerId);
          return states && { abilities: states, time, start };
        } : undefined} />
      {!roster.length && <Missing>Players not recorded</Missing>}
    </div>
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
    case "utility_choice": return <UtilityChoicePicture view={view} game={game} />;
    case "utility_places": return <UtilityPlacesPicture view={view} game={game} />;
    case "duels_table": return <DuelsTablePicture game={game} />;
    case "economy_chart": return <EconomyChartPicture view={view} game={game} />;
    case "economy_player": return <EconomyPlayerPicture view={view} game={game} />;
    case "heat_players": return <HeatPlayersPicture view={view} game={game} />;
    case "heat_notes": return <HeatNotesPicture view={view} game={game} />;
    case "round_team": return <RoundTeamPicture view={view} game={game} />;
  }
}

/**
 * Whether a box is narrower than what is in it and can be scrolled sideways. Checked again whenever the box or what is
 * in it changes size, as the picture is drawn once its data arrives.
 */
function useScrollsSideways(box: RefObject<HTMLDivElement | null>, kind: SnapshotView["kind"]) {
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    // A box that hides what overflows (a small picture in Ask) is not a place to scroll.
    const check = () => setScrolls(element.scrollWidth > element.clientWidth + 1
      && getComputedStyle(element).overflowX !== "hidden");
    check();
    if (typeof ResizeObserver !== "function") return;
    const watcher = new ResizeObserver(check);
    watcher.observe(element);
    if (element.firstElementChild) watcher.observe(element.firstElementChild);
    return () => watcher.disconnect();
  }, [box, kind]);
  return scrolls;
}

/**
 * A snapshot's picture, drawn again from the match data each time it is shown: nothing counted is kept with the
 * snapshot (DECISIONS D-037). What can no longer be drawn says why, and is never shown as empty or as zero. The
 * picture is only looked at, so nothing in it takes a click or the keyboard: a panel's Try again is put beside it. A
 * panel wider than the room it has scrolls sideways as a whole, by pointer or from the keyboard, so no part of it is
 * cut off.
 */
export function SnapshotPicture({ view, game }: { view: SnapshotView; game: PictureGame }) {
  const box = useRef<HTMLDivElement>(null);
  const scrolls = useScrollsSideways(box, view.kind);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const picture = (
    <>
      <div className="snapshot-picture" data-kind={view.kind} inert>
        <SnapshotContext.Provider value={null}>
          <PictureActionsContext value={actions}>
            <PictureOf view={view} game={game} />
          </PictureActionsContext>
        </SnapshotContext.Provider>
      </div>
      <div ref={setActions} className="snapshot-picture-actions" />
    </>
  );
  // A picture of the map fits its width. The other pictures are panels of the review, which can be wider than the
  // room a snapshot has (an Economy chart of many rounds on a phone).
  if (isMapView(view)) return picture;
  return (
    <div ref={box} className="snapshot-scroll" data-scrolls-sideways tabIndex={scrolls ? 0 : undefined} role={scrolls ? "region" : undefined}
      aria-label={scrolls ? "Snapshot, scroll sideways to see all of it" : undefined}>
      {picture}
    </div>
  );
}
