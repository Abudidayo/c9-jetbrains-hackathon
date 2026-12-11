import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { getGame } from "../api/client";
import type { components } from "../api/schema";
import { apiDate } from "../api/time";
import { useApi } from "../api/useApi";
import { getMapByName } from "../map";
import { CoachDrawings } from "./draw/CoachDrawings";
import { DrawingTools } from "./draw/DrawingTools";
import { useDrawingEditor } from "./draw/useDrawingEditor";
import { ReplayMap } from "./ReplayMap";
import { ReviewTabs, type ReviewTab } from "./ReviewTabs";
import { RoundBar } from "./RoundBar";
import { roundDuration } from "./roundClock";
import { StatsPanel } from "./stats/StatsPanel";
import { useStatsState } from "./stats/useStatsState";
import { TeamName } from "./TeamName";
import { useCoachTeam, type TeamColours } from "./useCoachTeam";
import "./review.css";

type Game = components["schemas"]["Game"];
type GameDetail = components["schemas"]["GameDetail"];

const matchDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

function MatchHeader({ game, colours }: { game: Game; colours: TeamColours }) {
  const [first, second] = game.teams;
  const event = game.event?.trim();
  const stage = game.stage?.trim();
  return (
    <header className="review-match">
      <h1 className="review-scoreline">
        <TeamName team={first} colours={colours} />{" "}
        <span className="review-score" title={game.score_scope}>
          <span className="review-score-label">Rounds won</span>{" "}
          <span>
            <span title={first?.missing.rounds_won}>{first?.rounds_won ?? "?"}</span>
            {" - "}
            <span title={second?.missing.rounds_won}>{second?.rounds_won ?? "?"}</span>
          </span>
        </span>{" "}
        <TeamName team={second} colours={colours} />
      </h1>
      <p className="review-metadata">
        <strong title={game.missing.map}>{game.map ?? "Map unknown"}</strong>
        {game.started_at
          ? <time dateTime={game.started_at}>{matchDate.format(apiDate(game.started_at))}</time>
          : <span title={game.missing.started_at}>Date unknown</span>}
        <span className="review-event">
          <span title={event ? undefined : game.missing.event}>{event || "Tournament unavailable"}</span>{" "}
          <span title={stage ? undefined : game.missing.stage}>{stage || "Stage unavailable"}</span>
        </span>
      </p>
      {game.source === "invented" && <span className="review-sample">Invented game</span>}
    </header>
  );
}

function ReviewFrame({ detail, team }: { detail: GameDetail; team: ReturnType<typeof useCoachTeam> }) {
  const { colours, blueTeamId, error: teamError } = team;
  const [tab, setTab] = useState<ReviewTab>("Replay");
  const [position, setPosition] = useState({ roundNumber: detail.rounds?.[0]?.number, seconds: 0 });
  const round = detail.rounds?.find((item) => item.number === position.roundNumber);
  const drawingSurface = useRef<SVGRectElement>(null);
  const editor = useDrawingEditor(detail.game.id, Boolean(getMapByName(detail.game.map)));
  const winner = detail.game.teams.find((team) => team.id === round?.winner_team_id);
  const coachTeam = detail.game.teams.find((team) => team.id === blueTeamId);
  const opponentTeam = detail.game.teams.find((team) => team.id !== blueTeamId);
  // Stats are kept here, so a trip to the Replay and back finds the Stats tab as it was left.
  const stats = useStatsState(detail.game.id, tab === "Stats");
  const focusReplayTab = useRef(false);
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

  // The button that was pressed is gone. Land on the Replay tab, so the next Tab key reaches the map.
  useEffect(() => {
    if (tab !== "Replay" || !focusReplayTab.current) return;
    focusReplayTab.current = false;
    document.getElementById("tab-Replay")?.focus();
  }, [tab]);

  return (
    <div className="game-review">
      <MatchHeader game={detail.game} colours={colours} />
      <ReviewTabs active={tab} select={setTab} />
      <div id="review-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="review-grid"
        onKeyDown={tab === "Replay" ? editor.onKeyDown : undefined}>
        <aside className={tab === "Replay" ? "review-tools review-draw-tools" : "review-tools"} aria-label="Tools">
          {tab === "Replay"
            ? <DrawingTools editor={editor} returnToMap={() => drawingSurface.current?.focus()} />
            : <h2>Tools</h2>}
        </aside>
        {tab === "Stats" ? (
          <StatsPanel gameId={detail.game.id} rounds={detail.rounds} coachTeam={coachTeam}
            opponentTeam={opponentTeam} selectedRound={position.roundNumber} selectRound={selectRound}
            watch={watch} state={stats} />
        ) : tab === "Replay" ? (
          <section className="review-map" aria-label="Replay map">
            <ReplayMap game={detail.game} round={round} seconds={position.seconds} blueTeamId={blueTeamId}>
              {view => <CoachDrawings view={view} editor={editor} surface={drawingSurface} />}
            </ReplayMap>
          </section>
        ) : <div className="review-placeholder"><h2>{tab}</h2></div>}
        <aside className="review-side" aria-label="Round details">
          <h2>{round ? `Round ${round.number}` : "Round details"}</h2>
          {round && showWinner && <dl><dt>Winner</dt><dd title={round.missing.winner_team_id}>{winner?.name ?? "Unknown"}</dd></dl>}
        </aside>
      </div>
      {teamError && <p className="review-team-error" role="alert">Could not load your team colours. {teamError.message}</p>}
      <RoundBar detail={detail} colours={colours} round={round} seconds={position.seconds}
        selectRound={selectRound}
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
