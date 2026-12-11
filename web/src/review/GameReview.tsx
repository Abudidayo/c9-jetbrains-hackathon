import { useCallback, useContext, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useParams } from "react-router-dom";
import { getGame } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { HeaderSlot } from "../headerSlot";
import { getMapByName } from "../map";
import { CoachDrawings } from "./draw/CoachDrawings";
import { DrawingTools } from "./draw/DrawingTools";
import { useDrawingEditor } from "./draw/useDrawingEditor";
import { HeatmapMap } from "./heatmap/HeatmapMap";
import { HeatmapPanel } from "./heatmap/HeatmapPanel";
import { useHeatmapState } from "./heatmap/useHeatmapState";
import { ReplayMap } from "./ReplayMap";
import { ReviewTabs, type ReviewTab } from "./ReviewTabs";
import { RoundBar } from "./RoundBar";
import { clockLabel, roundDuration } from "./roundClock";
import { StatsPanel } from "./stats/StatsPanel";
import { useStatsState } from "./stats/useStatsState";
import { TeamName } from "./TeamName";
import { useCoachTeam, type TeamColours } from "./useCoachTeam";
import { useMatchPlacement } from "./useMatchPlacement";
import { UtilityMap } from "./utility/UtilityMap";
import { UtilityPanel } from "./utility/UtilityPanel";
import { useUtilityState } from "./utility/useUtilityState";
import "./review.css";

type GameDetail = components["schemas"]["GameDetail"];

const matchDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

const recorded = (count: number) => `${count} round${count === 1 ? "" : "s"} recorded`;

// The match sits in the app's top bar, after the logo, like the prototype: the teams, the score, the map and date and
// the rounds recorded. When it does not fit there, or without the app shell (in a test), it heads the review instead,
// so its details are never squeezed against the navigation.
function MatchHeader({ detail, colours }: { detail: GameDetail; colours: TeamColours }) {
  const headerSlot = useContext(HeaderSlot);
  const element = useRef<HTMLDivElement>(null);
  const placement = useMatchPlacement(headerSlot, element);
  const { game, rounds } = detail;
  const [first, second] = game.teams;
  const event = game.event?.trim();
  const stage = game.stage?.trim();
  // The top bar keeps to the prototype's details. The tournament and stage are one hover away on the scoreline, and
  // stay on the game's cards in the Library and My team.
  const eventTitle = `${event || "Tournament unavailable"}, ${stage || "Stage unavailable"}`;
  const match = (
    <div className="review-match" ref={element}>
      <h1 className="review-scoreline" title={eventTitle}>
        <TeamName team={first} colours={colours} />{" "}
        <span className="review-score" title={`${eventTitle}\n${game.score_scope}`}>
          <span className="sr-only">Rounds won</span>{" "}
          <span title={first?.missing.rounds_won}>{first?.rounds_won ?? "?"}</span>
          {" - "}
          <span title={second?.missing.rounds_won}>{second?.rounds_won ?? "?"}</span>
        </span>{" "}
        <TeamName team={second} colours={colours} />
      </h1>
      {game.source === "invented" && <span className="review-sample">Invented game</span>}
      <p className="review-metadata">
        <span>
          <span title={game.missing.map}>{game.map ?? "Map unknown"}</span>,{" "}
          {game.started_at
            ? <time dateTime={game.started_at}>{matchDate.format(new Date(game.started_at))}</time>
            : <span title={game.missing.started_at}>Date unknown</span>}
        </span>
        {/* The service gives no match total. Saying "recorded" keeps a missing round summary from passing as a shorter game. */}
        {rounds ? <span title={recorded(rounds.length)}>{recorded(rounds.length)}</span> : <span title={detail.missing.rounds}>Rounds unknown</span>}
      </p>
    </div>
  );
  return headerSlot && placement === "header"
    ? createPortal(match, headerSlot)
    : <header className="review-match-bar">{match}</header>;
}

function ReviewFrame({ detail, team }: { detail: GameDetail; team: ReturnType<typeof useCoachTeam> }) {
  const { colours, blueTeamId, error: teamError } = team;
  const [tab, setTab] = useState<ReviewTab>("Replay");
  const [position, setPosition] = useState({ roundNumber: detail.rounds?.[0]?.number, seconds: 0 });
  const round = detail.rounds?.find((item) => item.number === position.roundNumber);
  const drawingSurface = useRef<SVGRectElement>(null);
  const editor = useDrawingEditor(detail.game.id, Boolean(getMapByName(detail.game.map)));
  const duration = roundDuration(round?.started_at, round?.ended_at);
  // Replay, Utility, Stats and Heatmap show the map with the coach's drawings. Utility, Stats and Heatmap use the side panel.
  const mapTab = tab === "Replay" || tab === "Utility" || tab === "Stats" || tab === "Heatmap";
  const coachTeam = detail.game.teams.find((team) => team.id === blueTeamId);
  const opponentTeam = detail.game.teams.find((team) => team.id !== blueTeamId);
  // Stats are kept here, so a trip to the Replay and back finds the Stats tab as it was left.
  const stats = useStatsState(detail.game.id, tab === "Stats");
  const utility = useUtilityState(detail.game.id, tab === "Utility");
  // The same for the Heatmap: its filters and the pictures already counted stay for the visit.
  const heat = useHeatmapState(detail.game.id, detail.rounds, blueTeamId, tab === "Heatmap");
  // With Pick rounds on, the round bar picks rounds for the heat instead of choosing one to replay.
  const picking = tab === "Heatmap" && heat.picking;
  const focusReplayTab = useRef(false);
  // The side panel of the Utility, Stats or Heatmap tab: only one is on screen at a time.
  const sidePanel = useRef<HTMLElement>(null);
  // The Economy view shows what each team bought. The winner of the same round would read as the buy's result.
  const showWinner = !(tab === "Stats" && stats.view === "Economy");

  // Open the Replay at a moment in a round, never past the recorded end of that round.
  function watch(roundNumber: number, seconds: number) {
    const target = detail.rounds?.find((item) => item.number === roundNumber);
    const duration = roundDuration(target?.started_at, target?.ended_at);
    setPosition({ roundNumber, seconds: duration === null ? seconds : Math.min(seconds, duration) });
    focusReplayTab.current = true;
    setTab("Replay");
  }

  // The one way to choose a round: the round bar and the Economy chart both use it.
  function selectRound(roundNumber: number) {
    setPosition({ roundNumber, seconds: 0 });
  }

  // The drawing shortcuts belong to the map and its tools. Keys pressed in the Utility, Stats or Heatmap panel are the panel's own.
  function drawingKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof Node && sidePanel.current?.contains(event.target)) return;
    editor.onKeyDown(event);
  }

  // The button that was pressed is gone. Land on the Replay tab, so the next Tab key reaches the map.
  useEffect(() => {
    if (tab !== "Replay" || !focusReplayTab.current) return;
    focusReplayTab.current = false;
    document.getElementById("tab-Replay")?.focus();
  }, [tab]);

  return (
    <div className="game-review">
      <MatchHeader key={detail.game.id} detail={detail} colours={colours} />
      <ReviewTabs active={tab} select={setTab} />
      <div id="review-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="review-grid"
        onKeyDown={mapTab ? drawingKeys : undefined}>
        <aside className={mapTab ? "review-tools review-draw-tools" : "review-tools"} aria-label="Tools">
          {mapTab
            ? <DrawingTools editor={editor} returnToMap={() => drawingSurface.current?.focus()} />
            : <h2>Tools</h2>}
        </aside>
        {tab === "Heatmap" ? (
          <section className="review-map" aria-label="Heat map">
            <HeatmapMap game={detail.game} state={heat} coachTeamId={blueTeamId ?? ""}>
              {view => <CoachDrawings view={view} editor={editor} surface={drawingSurface} />}
            </HeatmapMap>
          </section>
        ) : mapTab ? (
          <section className="review-map" aria-label={`${tab} map`}>
            {tab === "Utility" ? (
              <UtilityMap game={detail.game} coachTeam={coachTeam} opponentTeam={opponentTeam} state={utility}
                watch={watch}>
                {view => <CoachDrawings view={view} editor={editor} surface={drawingSurface} />}
              </UtilityMap>
            ) : (
              <ReplayMap game={detail.game} round={round} seconds={position.seconds} blueTeamId={blueTeamId}>
                {view => <CoachDrawings view={view} editor={editor} surface={drawingSurface} />}
              </ReplayMap>
            )}
          </section>
        ) : <div className="review-placeholder"><h2>{tab}</h2></div>}
        {tab === "Heatmap" ? (
          <aside ref={sidePanel} className="review-heat-side" aria-label="Heatmap filters">
            <HeatmapPanel game={detail.game} colours={colours} state={heat} />
          </aside>
        ) : tab === "Utility" ? (
          <UtilityPanel ref={sidePanel} coachTeam={coachTeam} opponentTeam={opponentTeam} watch={watch} state={utility} />
        ) : tab === "Stats" ? (
          <StatsPanel ref={sidePanel} gameId={detail.game.id} rounds={detail.rounds} coachTeam={coachTeam}
            opponentTeam={opponentTeam} selectedRound={position.roundNumber} selectRound={selectRound}
            watch={watch} state={stats} />
        ) : (
          <aside className="review-side" aria-label="Round details">
            <div className="review-side-head">
              <h2>{round ? `Round ${round.number}` : "Round details"}</h2>
              {round && duration !== null && <span>{clockLabel(position.seconds)} of {clockLabel(duration)}</span>}
            </div>
          </aside>
        )}
      </div>
      {teamError && <p className="review-team-error" role="alert">Could not load your team colours. {teamError.message}</p>}
      <RoundBar detail={detail} colours={colours} round={round} seconds={position.seconds} showResult={showWinner}
        selectRound={selectRound} pick={picking ? heat : undefined}
        seek={(seconds) => setPosition((current) => ({ ...current, seconds }))} />
    </div>
  );
}

export function GameReview() {
  const { gameId = "" } = useParams();
  const load = useCallback((signal: AbortSignal) => getGame(gameId, signal), [gameId]);
  const { loading, error, data } = useApi(load);
  const team = useCoachTeam(data?.game.teams ?? []);
  return (
    <>
      <title>Game review | Team Scouter</title>
      {!error && (loading || team.loading) && <p role="status">Loading game...</p>}
      {error && <p role="alert">{error.message}</p>}
      {data && !team.loading && <ReviewFrame key={gameId} detail={data} team={team} />}
    </>
  );
}
