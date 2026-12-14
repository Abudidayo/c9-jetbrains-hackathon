import { memo, useCallback, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useParams } from "react-router-dom";
import { getGame } from "../api/client";
import type { components } from "../api/schema";
import { apiDate } from "../api/time";
import { useApi } from "../api/useApi";
import { HeaderSlot } from "../headerSlot";
import { getMapByName } from "../map";
import type { MapLayer } from "../map";
import { AppearanceContext, defaultAppearance } from "../map/appearance";
import type { Appearance } from "../map/appearance";
import { AppearanceMenu } from "./AppearanceMenu";
import { AskPanel, askPanelId } from "./ask/AskPanel";
import { useQuestions } from "./ask/useQuestions";
import { CoachDrawings } from "./draw/CoachDrawings";
import { DrawingTools } from "./draw/DrawingTools";
import { typingFields, useDrawingEditor, type DrawingEditor } from "./draw/useDrawingEditor";
import { EvaluationPage } from "./evaluation/EvaluationPage";
import { useEvaluation } from "./evaluation/useEvaluation";
import { HeatmapMap } from "./heatmap/HeatmapMap";
import { HeatmapPanel } from "./heatmap/HeatmapPanel";
import { useHeatmapState } from "./heatmap/useHeatmapState";
import { ReplayMap } from "./ReplayMap";
import { ReviewTabs, type ReviewTab } from "./ReviewTabs";
import { RoundBar } from "./RoundBar";
import { roundResult } from "./roundResult";
import { RoundRoster } from "./RoundRoster";
import { StatsMap } from "./stats/StatsMap";
import { StatsPanel } from "./stats/StatsPanel";
import { useStatsState } from "./stats/useStatsState";
import { TeamName } from "./TeamName";
import { useCoachTeam, type TeamColours } from "./useCoachTeam";
import { useMatchPlacement } from "./useMatchPlacement";
import { useRoundPlayback } from "./useRoundPlayback";
import { UtilityMap } from "./utility/UtilityMap";
import { UtilityPanel } from "./utility/UtilityPanel";
import { useUtilityState } from "./utility/useUtilityState";
import "./review.css";

type GameDetail = components["schemas"]["GameDetail"];
type ReviewProps = { detail: GameDetail; team: ReturnType<typeof useCoachTeam> };

const StableTabs = memo(ReviewTabs);
const StableDrawingTools = memo(DrawingTools);
const StableCoachDrawings = memo(CoachDrawings);

const matchDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

// The page slides away before it is gone, unless the coach asked for less motion.
const closeTime = 180;

// The match, as "North vs South - Ascent, 1 Jan 2030". It stands in place of an evaluation's title until the coach
// writes one, and is never saved as theirs (D-036).
function matchTitle({ game }: GameDetail) {
  const [first, second] = game.teams;
  const teams = `${first?.name || "Unknown team"} vs ${second?.name || "Unknown team"}`;
  const date = game.started_at ? matchDate.format(new Date(game.started_at)) : null;
  const where = [game.map, date].filter(Boolean).join(", ");
  return where ? `${teams} - ${where}` : teams;
}

const recorded = (count: number) => `${count} round${count === 1 ? "" : "s"} recorded`;

// The match sits in the app's top bar, after the logo, like the prototype: the teams, the score, the map and date and
// the rounds recorded. When it does not fit there, or without the app shell (in a test), it heads the review instead,
// so its details are never squeezed against the navigation.
const MatchHeader = memo(function MatchHeader({ detail, colours }: { detail: GameDetail; colours: TeamColours }) {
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
            ? <time dateTime={game.started_at}>{matchDate.format(apiDate(game.started_at))}</time>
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
});

function ReviewFrame({ detail, team, editor, tab, setTab, setAppearance, stats, utility, heat, questions }: ReviewProps & {
  editor: DrawingEditor; tab: ReviewTab; setTab: (tab: ReviewTab) => void; setAppearance: (value: Appearance) => void;
  stats: ReturnType<typeof useStatsState>; utility: ReturnType<typeof useUtilityState>; heat: ReturnType<typeof useHeatmapState>;
  questions: ReturnType<typeof useQuestions>;
}) {
  const { colours, blueTeamId, error: teamError } = team;
  const active = tab === "Replay";
  const playback = useRoundPlayback(detail.game.id, detail.rounds);
  const { round, index, seconds, duration, request, start, pause } = playback;
  const drawingSurface = useRef<SVGRectElement>(null);
  const returnToMap = useCallback(() => drawingSurface.current?.focus(), []);
  const drawingLayer = useCallback<MapLayer>(view =>
    <StableCoachDrawings view={view} editor={editor} surface={drawingSurface} />, [editor]);
  const [evaluationView, setEvaluationView] = useState<"closed" | "open" | "closing">("closed");
  const evaluation = useEvaluation(detail.game.id, evaluationView !== "closed");
  const { flush: flushEvaluation } = evaluation;
  const evaluationButton = useRef<HTMLButtonElement>(null);
  const closingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Closing sends any typing still waiting to be saved. The focus goes back to the Evaluations button, unless the
  // page was closed by choosing a view.
  const closeEvaluation = useCallback((returnFocus = true) => {
    if (evaluationView !== "open") return;
    flushEvaluation();
    setEvaluationView("closing");
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    closingTimer.current = setTimeout(() => {
      setEvaluationView("closed");
      if (returnFocus) evaluationButton.current?.focus();
    }, reduced ? 0 : closeTime);
  }, [evaluationView, flushEvaluation]);
  // The review can't be reached under the page, so the replay stops while the coach writes.
  const toggleEvaluation = useCallback(() => {
    if (evaluationView === "open") return closeEvaluation();
    clearTimeout(closingTimer.current);
    pause();
    setEvaluationView("open");
  }, [evaluationView, closeEvaluation, pause]);
  const selectTab = useCallback((next: ReviewTab) => {
    if (next !== "Replay") pause();
    setTab(next);
    closeEvaluation(false);
  }, [pause, setTab, closeEvaluation]);
  useEffect(() => () => clearTimeout(closingTimer.current), []);
  const covered = evaluationView !== "closed";
  const [askOpen, setAskOpen] = useState(false);
  const askOpener = useRef<HTMLButtonElement>(null);
  const askField = useRef<HTMLInputElement>(null);
  // The panel hides under the Evaluations page and shows again once it has closed, but only opening it moves the focus.
  const showAsk = askOpen && !covered;
  useEffect(() => {
    if (askOpen) askField.current?.focus({ preventScroll: true });
  }, [askOpen]);
  const coachTeam = detail.game.teams.find((team) => team.id === blueTeamId);
  const opponentTeam = detail.game.teams.find((team) => team.id !== blueTeamId);
  const appearanceMenu = getMapByName(detail.game.map) && <AppearanceMenu change={setAppearance} />;
  // With Pick rounds on, the round bar picks rounds for the heat instead of choosing one to replay.
  const picking = tab === "Heatmap" && heat.picking;
  const focusReplayTab = useRef(false);
  // The side panel of the Utility, Stats or Heatmap tab: only one is on screen at a time.
  const sidePanel = useRef<HTMLElement>(null);
  const economy = tab === "Stats" && stats.view === "Economy";
  // The Economy view shows what each team bought. The winner of the same round would read as the buy's result.
  const showWinner = !economy;

  function closeAsk() {
    setAskOpen(false);
    askOpener.current?.focus();
  }

  const spikeEnding = showWinner && round && duration !== null && seconds >= duration
    ? roundResult(round, detail.game.teams).spikeEnding
    : undefined;
  const frame = spikeEnding ? { ...playback.frame, spike: { kind: spikeEnding } } : playback.frame;

  // Open the Replay at a moment in a round, never past the recorded end of that round.
  function watch(roundNumber: number, seconds: number) {
    playback.jumpTo(detail.rounds?.findIndex((item) => item.number === roundNumber) ?? -1, seconds);
    focusReplayTab.current = true;
    setTab("Replay");
  }

  // The Economy chart picks a round by its number. It goes through the playback, as the round bar does, so both
  // choose rounds the same way.
  const { selectRound: selectRoundIndex } = playback;
  const selectRound = useCallback((roundNumber: number) => {
    selectRoundIndex(detail.rounds?.findIndex((item) => item.number === roundNumber) ?? -1);
  }, [detail.rounds, selectRoundIndex]);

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
    // The review tabs, the round buttons and the time slider use the arrow keys themselves. Space has nothing to do there,
    // because the tab or the round with the focus is the chosen one already, so it plays and pauses like anywhere else.
    const ownArrows = target?.closest("input, [role='tab']");
    switch (event.key) {
      case " ": case "Spacebar":
        if (!ownArrows && target?.closest("button, a, [role='button'], [role='link']")) return;
        if (!event.repeat) playback.toggle();
        break;
      case "ArrowLeft": case "ArrowRight": {
        if (ownArrows) return;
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

  function onKeyDown(event: KeyboardEvent | globalThis.KeyboardEvent) {
    // The drawing shortcuts work from the whole page: the time slider, the rounds, the tabs, and while nothing has the
    // focus. Keys pressed in the Utility, Stats or Heatmap panel are the panel's own, and while the Evaluations page is
    // open every key is the page's.
    if (covered || (event.target instanceof Node && sidePanel.current?.contains(event.target))) return;
    editor.onKeyDown(event);
    if (active) onPlaybackKeyDown(event);
  }

  const onBodyKeyDown = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.target === document.body) onKeyDown(event);
  });
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => onBodyKeyDown(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  return (
    <div className="game-review" onKeyDown={onKeyDown}>
      <MatchHeader key={detail.game.id} detail={detail} colours={colours} />
      <StableTabs active={tab} select={selectTab} evaluationOpen={evaluationView === "open"}
        evaluationButton={evaluationButton} toggleEvaluation={toggleEvaluation} />
      <div className="review-body">
      {/* Under the Evaluations page the review can't be reached, so the keyboard stays on the page. */}
      <div className="review-covered" inert={covered}>
      <div id="review-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="review-grid">
        <aside className="review-tools review-draw-tools" aria-label="Tools">
          <StableDrawingTools editor={editor} returnToMap={returnToMap} />
        </aside>
        <section className="review-map" aria-label={tab === "Heatmap" ? "Heat map" : `${tab} map`}>
          {tab === "Heatmap" ? (
            <HeatmapMap game={detail.game} state={heat} coachTeamId={blueTeamId ?? ""}>
              {drawingLayer}
            </HeatmapMap>
          ) : tab === "Stats" ? (
            <StatsMap game={detail.game} rounds={detail.rounds} coachTeamId={coachTeam?.id} opponentTeamId={opponentTeam?.id}
              state={stats} round={round} request={request}>
              {drawingLayer}
            </StatsMap>
          ) : tab === "Utility" ? (
            <UtilityMap game={detail.game} coachTeam={coachTeam} opponentTeam={opponentTeam} state={utility}
              watch={watch}>
              {drawingLayer}
            </UtilityMap>
          ) : (
            <ReplayMap game={detail.game} round={round} frame={frame} frameAt={playback.frameAt} start={start}
              seconds={seconds} request={request} blueTeamId={blueTeamId} glide={playback.glide}>
              {drawingLayer}
            </ReplayMap>
          )}
          {appearanceMenu}
          <button ref={askOpener} type="button" className="ask-button ask-opener" aria-label="Ask little homie"
            aria-controls={askPanelId} aria-expanded={showAsk} onClick={showAsk ? closeAsk : () => setAskOpen(true)}>
            <svg viewBox="0 0 20 20" stroke="currentColor" aria-hidden="true"><path d="M3 4h14v10H9l-4 3v-3H3z" /></svg>
            Ask
          </button>
        </section>
        {tab === "Heatmap" ? (
          <aside ref={sidePanel} className="review-heat-side" aria-label="Heatmap filters" inert={showAsk}>
            <HeatmapPanel game={detail.game} colours={colours} state={heat} covered={showAsk} />
          </aside>
        ) : tab === "Utility" ? (
          <UtilityPanel ref={sidePanel} coachTeam={coachTeam} opponentTeam={opponentTeam} watch={watch} state={utility} inert={showAsk} />
        ) : tab === "Stats" ? (
          <StatsPanel ref={sidePanel} gameId={detail.game.id} rounds={detail.rounds} coachTeam={coachTeam}
            opponentTeam={opponentTeam} selectedRound={round?.number} selectRound={selectRound}
            watch={watch} state={stats} inert={showAsk} />
        ) : (
          <aside className="review-side" aria-label="Round details" inert={showAsk}>
            <RoundRoster round={round} frame={frame} teams={detail.game.teams} colours={colours}
              seconds={seconds} duration={duration} hasSamples={Boolean(request.data?.players?.length)} loading={request.loading} />
          </aside>
        )}
        <AskPanel open={showAsk} economy={economy} close={closeAsk} work={questions} field={askField} />
      </div>
      {teamError && <p className="review-team-error" role="alert">Could not load your team colours. {teamError.message}</p>}
      <RoundBar detail={detail} colours={colours} playback={playback} selectRoundNumber={selectRound} tab={tab}
        showResult={showWinner} pick={picking ? heat : undefined} />
      </div>
      {covered && (
        <EvaluationPage editor={evaluation} matchTitle={matchTitle(detail)} closing={evaluationView === "closing"}
          close={closeEvaluation} />
      )}
      </div>
    </div>
  );
}

function ReviewWithDrawings({ detail, team }: ReviewProps) {
  // The playback clock updates the child without re-running the drawing editor or the other tabs' filters.
  const editor = useDrawingEditor(detail.game.id, Boolean(getMapByName(detail.game.map)));
  const questions = useQuestions(detail.game.id);
  const [tab, setTab] = useState<ReviewTab>("Replay");
  // Stats are kept here, so a trip to the Replay and back finds the Stats tab as it was left.
  const stats = useStatsState(detail.game.id, tab === "Stats");
  const utility = useUtilityState(detail.game.id, tab === "Utility");
  // The same for the Heatmap: its filters and the pictures already counted stay for the visit.
  const heat = useHeatmapState(detail.game.id, detail.rounds, team.blueTeamId, tab === "Heatmap");
  const [appearance, setAppearance] = useState(defaultAppearance);
  return (
    <AppearanceContext value={appearance}>
      <ReviewFrame detail={detail} team={team} editor={editor} tab={tab} setTab={setTab} setAppearance={setAppearance}
        stats={stats} utility={utility} heat={heat} questions={questions} />
    </AppearanceContext>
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
      {data && !team.loading && <ReviewWithDrawings key={gameId} detail={data} team={team} />}
    </>
  );
}
