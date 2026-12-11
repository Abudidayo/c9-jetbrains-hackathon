import { memo, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useParams } from "react-router-dom";
import { getGame } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { getMapByName } from "../map";
import type { MapLayer } from "../map";
import { CoachDrawings } from "./draw/CoachDrawings";
import { DrawingTools } from "./draw/DrawingTools";
import { typingFields, useDrawingEditor, type DrawingEditor } from "./draw/useDrawingEditor";
import { ReplayMap } from "./ReplayMap";
import { ReviewTabs, type ReviewTab } from "./ReviewTabs";
import { RoundBar } from "./RoundBar";
import { roundResult } from "./roundResult";
import { RoundRoster } from "./RoundRoster";
import { StatsPanel } from "./stats/StatsPanel";
import { useStatsState } from "./stats/useStatsState";
import { TeamName } from "./TeamName";
import { useCoachTeam, type TeamColours } from "./useCoachTeam";
import { useRoundPlayback } from "./useRoundPlayback";
import "./review.css";

type Game = components["schemas"]["Game"];
type GameDetail = components["schemas"]["GameDetail"];
type ReviewProps = { detail: GameDetail; team: ReturnType<typeof useCoachTeam> };

const StableTabs = memo(ReviewTabs);
const StableDrawingTools = memo(DrawingTools);
const StableCoachDrawings = memo(CoachDrawings);

const matchDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

const MatchHeader = memo(function MatchHeader({ game, colours }: { game: Game; colours: TeamColours }) {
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
          ? <time dateTime={game.started_at}>{matchDate.format(new Date(game.started_at))}</time>
          : <span title={game.missing.started_at}>Date unknown</span>}
        <span className="review-event">
          <span title={event ? undefined : game.missing.event}>{event || "Tournament unavailable"}</span>{" "}
          <span title={stage ? undefined : game.missing.stage}>{stage || "Stage unavailable"}</span>
        </span>
      </p>
      {game.source === "invented" && <span className="review-sample">Invented game</span>}
    </header>
  );
});

function ReviewFrame({ detail, team, editor }: ReviewProps & { editor: DrawingEditor }) {
  const { colours, blueTeamId, error: teamError } = team;
  const [tab, setTab] = useState<ReviewTab>("Replay");
  const active = tab === "Replay";
  const playback = useRoundPlayback(detail.game.id, detail.rounds);
  const { round, index, seconds, duration, request, start, pause } = playback;
  const spikeKind = playback.frame.spike.kind;
  const spikeEnding = round && duration !== null && seconds >= duration
    && spikeKind !== "defused" && spikeKind !== "exploded"
    ? roundResult(round, detail.game.teams).spikeEnding
    : undefined;
  const frame = spikeEnding ? { ...playback.frame, spike: { kind: spikeEnding } } : playback.frame;
  const drawingSurface = useRef<SVGRectElement>(null);
  const returnToMap = useCallback(() => drawingSurface.current?.focus(), []);
  const drawingLayer = useCallback<MapLayer>(view =>
    <StableCoachDrawings view={view} editor={editor} surface={drawingSurface} />, [editor]);
  const selectTab = useCallback((next: ReviewTab) => {
    if (next !== "Replay") pause();
    setTab(next);
  }, [pause]);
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
    playback.jumpTo(detail.rounds?.findIndex((item) => item.number === roundNumber) ?? -1, seconds);
    focusReplayTab.current = true;
    setTab("Replay");
  }

  // The Economy chart picks a round by its number. It goes through the playback, as the round bar does, so both
  // choose rounds the same way.
  function selectRound(roundNumber: number) {
    playback.selectRound(detail.rounds?.findIndex((item) => item.number === roundNumber) ?? -1);
  }

  // The button that was pressed is gone. Land on the Replay tab, so the next Tab key reaches the map.
  useEffect(() => {
    if (tab !== "Replay" || !focusReplayTab.current) return;
    focusReplayTab.current = false;
    document.getElementById("tab-Replay")?.focus();
  }, [tab]);

  function onPlaybackKeyDown(event: KeyboardEvent | globalThis.KeyboardEvent) {
    const target = event.target instanceof Element ? event.target : null;
    const nativeEvent = "nativeEvent" in event ? event.nativeEvent : event;
    if (target?.closest(typingFields) || event.defaultPrevented || nativeEvent.isComposing
      || event.altKey || event.ctrlKey || event.metaKey) return;
    // Tabs and radios keep their own Space and arrow keys, and the time slider handles the playback keys itself.
    if (target?.closest("input, [role='tab'], [role='radio']")) return;
    switch (event.key) {
      case " ": case "Spacebar":
        if (event.repeat || target?.closest("button, a, [role='button'], [role='link']")) return;
        playback.toggle();
        break;
      case "ArrowLeft": case "ArrowRight": {
        const step = event.shiftKey ? 5 : 1;
        playback.seek(seconds + (event.key === "ArrowRight" ? step : -step));
        break;
      }
      case "[": playback.selectRound(index - 1); break;
      case "]": playback.selectRound(index + 1); break;
      default: return;
    }
    event.preventDefault();
  }

  function onKeyDown(event: KeyboardEvent) {
    editor.onKeyDown(event);
    onPlaybackKeyDown(event);
  }

  const onBodyKeyDown = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.target === document.body) onPlaybackKeyDown(event);
  });
  useEffect(() => {
    if (!active) return;
    const listener = (event: globalThis.KeyboardEvent) => onBodyKeyDown(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [active]);

  return (
    <div className="game-review" onKeyDown={active ? onKeyDown : undefined}>
      <MatchHeader game={detail.game} colours={colours} />
      <StableTabs active={tab} select={selectTab} />
      <div id="review-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="review-grid">
        <aside className={active ? "review-tools review-draw-tools" : "review-tools"} aria-label="Tools">
          {active
            ? <StableDrawingTools editor={editor} returnToMap={returnToMap} />
            : <h2>Tools</h2>}
        </aside>
        {tab === "Stats" ? (
          <StatsPanel gameId={detail.game.id} rounds={detail.rounds} coachTeam={coachTeam}
            opponentTeam={opponentTeam} selectedRound={round?.number} selectRound={selectRound}
            watch={watch} state={stats} />
        ) : active ? (
          <section className="review-map" aria-label="Replay map">
            <ReplayMap game={detail.game} round={round} frame={frame} hasStart={Number.isFinite(start)}
              request={request} blueTeamId={blueTeamId} glide={playback.playing && !playback.scrubbing}>
              {drawingLayer}
            </ReplayMap>
          </section>
        ) : <div className="review-placeholder"><h2>{tab}</h2></div>}
        <aside className="review-side" aria-label="Round details">
          {active ? <RoundRoster round={round} frame={frame} teams={detail.game.teams} colours={colours}
            seconds={seconds} duration={duration} hasSamples={Boolean(request.data?.players?.length)} loading={request.loading} />
            : <>
              <h2>{round ? `Round ${round.number}` : "Round details"}</h2>
              {round && showWinner && <dl><dt>Winner</dt><dd title={round.missing.winner_team_id}>{winner?.name ?? "Unknown"}</dd></dl>}
            </>}
        </aside>
      </div>
      {teamError && <p className="review-team-error" role="alert">Could not load your team colours. {teamError.message}</p>}
      <RoundBar detail={detail} colours={colours} playback={playback} active={active} showResult={showWinner} />
    </div>
  );
}

function ReviewWithDrawings({ detail, team }: ReviewProps) {
  // Playback updates the child every frame. The drawing editor only updates for drawing work.
  const editor = useDrawingEditor(detail.game.id, Boolean(getMapByName(detail.game.map)));
  return <ReviewFrame detail={detail} team={team} editor={editor} />;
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
      {data && !team.loading && <ReviewWithDrawings key={gameId} detail={data} team={team} />}
    </>
  );
}
