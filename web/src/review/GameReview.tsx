import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useParams } from "react-router-dom";
import { getGame } from "../api/client";
import type { components } from "../api/schema";
import { useApi } from "../api/useApi";
import { HeaderSlot } from "../headerSlot";
import { getMapByName } from "../map";
import { CoachDrawings } from "./draw/CoachDrawings";
import { DrawingTools } from "./draw/DrawingTools";
import { EvaluationPage } from "./evaluation/EvaluationPage";
import { blockLimit, textLimit, useEvaluation, type SnapshotSave } from "./evaluation/useEvaluation";
import { useDrawingEditor } from "./draw/useDrawingEditor";
import { HeatmapMap } from "./heatmap/HeatmapMap";
import { HeatmapPanel } from "./heatmap/HeatmapPanel";
import { shownOf } from "./heatmap/shown";
import { useHeatmapState } from "./heatmap/useHeatmapState";
import { ReplayMap } from "./ReplayMap";
import { ReviewTabs, type ReviewTab } from "./ReviewTabs";
import { RoundBar } from "./RoundBar";
import { heatChoiceOf, heatWords, snapshotOf, utilityChoiceOf, type MapNow } from "./snapshot/describe";
import { SnapshotCamera, SnapshotToast } from "./snapshot/SnapshotCamera";
import { SnapshotNote } from "./snapshot/SnapshotNote";
import { SnapshotPicker } from "./snapshot/SnapshotPicker";
import { SnapshotPicture, type PictureGame } from "./snapshot/SnapshotPicture";
import { newPictureCache } from "./snapshot/pictureData";
import { SnapshotContext, type SnapshotControls } from "./snapshot/snapshotParts";
import type { PartTarget, Rect, SnapshotView, Taken } from "./snapshot/snapshotView";
import "./snapshot/snapshot.css";
import { clockLabel, roundDuration } from "./roundClock";
import { StatsPanel } from "./stats/StatsPanel";
import { useStatsState } from "./stats/useStatsState";
import { TeamName } from "./TeamName";
import { useCoachTeam, type TeamColours } from "./useCoachTeam";
import { UtilityMap } from "./utility/UtilityMap";
import { UtilityPanel } from "./utility/UtilityPanel";
import { useUtilityState } from "./utility/useUtilityState";
import "./review.css";

type GameDetail = components["schemas"]["GameDetail"];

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

/**
 * Where the camera is: off, picking a part, or writing the note for what was picked. The note is saving while the
 * snapshot is on its way, and keeps why it was not saved until the coach tries again.
 */
type SnapshotStep =
  | { step: "idle" }
  | { step: "picking" }
  | {
    step: "note"; taken: Taken; pick: Rect; prefer: "left" | "right"; from: HTMLElement | null;
    saving: boolean; failure: string | null;
  };

const characterCount = new Intl.NumberFormat("en-GB").format(textLimit);

/** Why a snapshot was not saved, in plain words. The note stays open with its text, so the coach can try again. */
function notSavedWords(result: Exclude<SnapshotSave, { saved: true }>) {
  switch (result.reason) {
    case "failed":
      return `Not saved. ${result.words ?? "The snapshot could not be saved."} Your note is kept here, so you can try again.`;
    case "refused":
      return "Not saved. The local match service would not take this snapshot, so it was left out of your evaluation.";
    case "too_long":
      return `Not saved. A text is over ${characterCount} characters. Shorten it, then save again.`;
    case "full":
      return `Not saved. Your evaluation already has ${blockLimit} blocks. Remove one, then save again.`;
  }
}

/** The part of the window the review takes, so the note stays in it. */
function onScreen(element: HTMLElement | null): Rect {
  const box = element?.getBoundingClientRect();
  return {
    left: Math.max(0, box?.left ?? 0),
    top: Math.max(0, box?.top ?? 0),
    right: Math.min(window.innerWidth, box?.right ?? window.innerWidth),
    bottom: Math.min(window.innerHeight, box?.bottom ?? window.innerHeight),
  };
}

const recorded = (count: number) => `${count} round${count === 1 ? "" : "s"} recorded`;

// The match sits in the app's top bar, after the logo. Without the app shell (in a test) it heads the review instead.
function MatchHeader({ detail, colours }: { detail: GameDetail; colours: TeamColours }) {
  const slot = useContext(HeaderSlot);
  const { game, rounds } = detail;
  const [first, second] = game.teams;
  const event = game.event?.trim();
  const stage = game.stage?.trim();
  const eventTitle = `${event || "Tournament unavailable"}, ${stage || "Stage unavailable"}`;
  const match = (
    <div className="review-match">
      <h1 className="review-scoreline">
        <TeamName team={first} colours={colours} />{" "}
        <span className="review-score" title={game.score_scope}>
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
        {/* The tournament and stage shorten to fit. Hovering shows them in full. */}
        <span className="review-event" title={eventTitle}>
          <span title={event ? undefined : game.missing.event}>{event || "Tournament unavailable"}</span>{", "}
          <span title={stage ? undefined : game.missing.stage}>{stage || "Stage unavailable"}</span>
        </span>
      </p>
    </div>
  );
  return slot ? createPortal(match, slot) : <header className="review-match-bar">{match}</header>;
}

function ReviewFrame({ detail, team }: { detail: GameDetail; team: ReturnType<typeof useCoachTeam> }) {
  const { colours, blueTeamId, error: teamError } = team;
  const [tab, setTab] = useState<ReviewTab>("Replay");
  const [evaluationView, setEvaluationView] = useState<"closed" | "open" | "closing">("closed");
  const [snapshot, setSnapshot] = useState<SnapshotStep>({ step: "idle" });
  // The camera's step as last drawn, for a save that comes back after the coach may have moved on.
  const snapshotNow = useRef(snapshot);
  useLayoutEffect(() => {
    snapshotNow.current = snapshot;
  });
  // Each save shows "Saved to Evaluations" afresh. Zero: nothing to say.
  const [savedCount, setSavedCount] = useState(0);
  // The evaluation is read as soon as the camera is used, so the snapshot can be saved to it.
  const evaluation = useEvaluation(detail.game.id, evaluationView !== "closed" || snapshot.step !== "idle");
  const camera = useRef<HTMLButtonElement>(null);
  const mapArea = useRef<HTMLElement>(null);
  const reviewBody = useRef<HTMLDivElement>(null);
  const evaluationButton = useRef<HTMLButtonElement>(null);
  const closingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [position, setPosition] = useState({ roundNumber: detail.rounds?.[0]?.number, seconds: 0 });
  // The match data behind snapshot pictures, asked for once per visit to the review. A game read again (a re-import)
  // is asked for afresh on the next visit.
  const [pictureCache] = useState(newPictureCache);
  const round = detail.rounds?.find((item) => item.number === position.roundNumber);
  const drawingSurface = useRef<SVGRectElement>(null);
  const editor = useDrawingEditor(detail.game.id, Boolean(getMapByName(detail.game.map)));
  const duration = roundDuration(round?.started_at, round?.ended_at);
  // Every view shows the map with the coach's drawings. Utility, Stats and Heatmap use the side panel.
  const coachTeam = detail.game.teams.find((team) => team.id === blueTeamId);
  const opponentTeam = detail.game.teams.find((team) => team.id !== blueTeamId);
  // Stats are kept here, so a trip to the Replay and back finds the Stats tab as it was left.
  const stats = useStatsState(detail.game.id, tab === "Stats");
  const utility = useUtilityState(detail.game.id, tab === "Utility");
  // The same for the Heatmap: its filters and the pictures already counted stay for the visit.
  const heat = useHeatmapState(detail.game.id, detail.rounds, blueTeamId, tab === "Heatmap");
  // With Pick rounds on, the round bar picks rounds for the heat instead of choosing one to replay.
  const picking = tab === "Heatmap" && heat.picking;
  // The tab that gets the focus once it is on screen: the button that took the coach there is gone.
  const focusTab = useRef<ReviewTab | null>(null);
  const statsPanel = useRef<HTMLElement>(null);
  const heatPanel = useRef<HTMLElement>(null);
  // The Economy view shows what each team bought. The winner of the same round would read as the buy's result.
  const showWinner = !(tab === "Stats" && stats.view === "Economy");

  // Puts the round bar on a moment in a round, never past the recorded end of that round. A round not in the record
  // leaves the bar where it is.
  function goTo(roundNumber: number, seconds: number) {
    const target = detail.rounds?.find((item) => item.number === roundNumber);
    if (!target) return;
    const duration = roundDuration(target.started_at, target.ended_at);
    setPosition({ roundNumber, seconds: duration === null ? seconds : Math.min(seconds, duration) });
  }

  // Open the Replay at a moment in a round.
  function watch(roundNumber: number, seconds: number) {
    goTo(roundNumber, seconds);
    focusTab.current = "Replay";
    setTab("Replay");
  }

  // The one way to choose a round: the round bar and the Economy chart both use it.
  function selectRound(roundNumber: number) {
    setPosition({ roundNumber, seconds: 0 });
  }

  // The drawing shortcuts belong to the map and its tools. Keys pressed in the Stats or Heatmap panel are the panel's own.
  function drawingKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof Node
      && (statsPanel.current?.contains(event.target) || heatPanel.current?.contains(event.target))) return;
    editor.onKeyDown(event);
  }

  function openEvaluation() {
    clearTimeout(closingTimer.current);
    setEvaluationView("open");
  }

  // Closing sends any typing still waiting to be saved. The focus goes back to the Evaluations button, unless the
  // page was closed by choosing a view.
  function closeEvaluation(returnFocus = true) {
    if (evaluationView !== "open") return;
    evaluation.flush();
    setEvaluationView("closing");
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    closingTimer.current = setTimeout(() => {
      setEvaluationView("closed");
      if (returnFocus) evaluationButton.current?.focus();
    }, reduced ? 0 : closeTime);
  }

  function selectTab(next: ReviewTab) {
    setTab(next);
    closeEvaluation(false);
  }

  useEffect(() => () => clearTimeout(closingTimer.current), []);

  // The button that was pressed is gone. Land on the tab, so the next Tab key reaches the map.
  useEffect(() => {
    if (focusTab.current !== tab) return;
    focusTab.current = null;
    document.getElementById(`tab-${tab}`)?.focus();
  }, [tab]);

  // What the review shows now, as a snapshot needs it.
  function mapNow(): MapNow | null {
    let shows: MapNow["shows"];
    if (tab === "Heatmap") {
      const heatmap = heatChoiceOf(heat);
      const { who } = shownOf(heat.answer.data ?? heat.answer.roster, heat, detail.game.teams);
      shows = { kind: "heat_map", heatmap, words: heatWords(heatmap, who) };
    } else if (tab === "Utility") {
      const { choice, words } = utilityChoiceOf(utility, opponentTeam?.id ?? coachTeam?.id);
      shows = { kind: "utility_map", utility: choice, words };
    } else if (position.roundNumber !== undefined) {
      shows = { kind: "replay_map", round_number: position.roundNumber, seconds: position.seconds };
    } else return null;
    return { mapName: detail.game.map, drawings: editor.drawings, shows };
  }

  function takeSnapshot(target: PartTarget, pick: Rect, from: HTMLElement | null) {
    const moment = position.roundNumber === undefined ? null : { round_number: position.roundNumber, seconds: position.seconds };
    const taken = snapshotOf(target, { map: mapNow(), heatmap: heatChoiceOf(heat), moment });
    if (!taken) {
      setSnapshot({ step: "idle" });
      return;
    }
    setSnapshot({
      step: "note", taken, pick, prefer: target.part === "map" ? "right" : "left", from, saving: false, failure: null,
    });
  }

  function startPicking() {
    closeEvaluation(false);
    setSavedCount(0);
    setSnapshot({ step: "picking" });
  }

  // Leaving the note or the picking puts the focus back on what started it.
  function stopSnapshot(from: HTMLElement | null = null) {
    setSnapshot({ step: "idle" });
    (from?.isConnected ? from : camera.current)?.focus({ preventScroll: true });
  }

  // "Saved to Evaluations" shows only once the snapshot is saved. Until then the note stays open; if it was not saved,
  // the note keeps its text and says why.
  async function saveSnapshot(note: string) {
    if (snapshot.step !== "note" || snapshot.saving) return;
    const open = snapshot;
    setSnapshot({ ...open, saving: true, failure: null });
    const result = await evaluation.addSnapshot({ view: open.taken.view, title: open.taken.title, note });
    // The coach may have closed the note while it was saving: a saved snapshot still says so.
    const current = snapshotNow.current;
    const stillOpen = current.step === "note" && current.taken === open.taken;
    if (result.saved) {
      setSavedCount((count) => count + 1);
      if (stillOpen) stopSnapshot(open.from);
      return;
    }
    if (stillOpen) setSnapshot({ ...open, saving: false, failure: notSavedWords(result) });
  }

  // Back to where a snapshot came from: its tab, round and moment, and its filters, as far as the review has them.
  function openSnapshot(view: SnapshotView) {
    let next: ReviewTab;
    switch (view.kind) {
      case "replay_map":
        goTo(view.round_number, view.seconds);
        next = "Replay";
        break;
      case "utility_map":
        utility.restore(view.utility);
        next = "Utility";
        break;
      case "heat_map":
      case "heat_player":
        heat.restore(view.heatmap);
        next = "Heatmap";
        break;
      case "duel":
        stats.setView("Duels");
        stats.setOpenPair({ row: view.row_player_id, col: view.col_player_id });
        next = "Stats";
        break;
      case "economy_team":
        stats.setView("Economy");
        selectRound(view.round_number);
        next = "Stats";
        break;
    }
    // The round bar goes back to where it was too, on the tabs that keep it.
    if ("moment" in view && view.moment) goTo(view.moment.round_number, view.moment.seconds);
    focusTab.current = next;
    setTab(next);
    closeEvaluation(false);
    if (next === tab) document.getElementById(`tab-${next}`)?.focus();
  }

  const controls: SnapshotControls = {
    picking: snapshot.step === "picking",
    take: (target, part, from) => {
      const box = (part ?? from)?.getBoundingClientRect();
      takeSnapshot(target, box ?? onScreen(reviewBody.current), from);
    },
  };
  const pictureGame: PictureGame = useMemo(() => ({ detail, coachTeamId: blueTeamId, colours, cache: pictureCache }),
    [detail, blueTeamId, colours, pictureCache]);
  const cameraButton = (
    <SnapshotCamera ref={camera} on={snapshot.step === "picking"}
      toggle={() => snapshot.step === "picking" ? stopSnapshot() : startPicking()} />
  );

  return (
    <div className="game-review">
      <MatchHeader detail={detail} colours={colours} />
      <ReviewTabs active={tab} select={selectTab} evaluationOpen={evaluationView === "open"}
        evaluationButton={evaluationButton}
        toggleEvaluation={() => evaluationView === "open" ? closeEvaluation() : openEvaluation()} />
      <div ref={reviewBody} className="review-body">
      {/* Under the Evaluations page the review can't be reached, so the keyboard stays on the page. */}
      <div className="review-covered" inert={evaluationView !== "closed"}>
      <SnapshotContext.Provider value={controls}>
      <div id="review-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="review-grid"
        onKeyDown={drawingKeys}>
        <aside className="review-tools review-draw-tools" aria-label="Tools">
          <DrawingTools editor={editor} returnToMap={() => drawingSurface.current?.focus()} />
        </aside>
        {tab === "Heatmap" ? (
          <section ref={mapArea} className="review-map" aria-label="Heat map">
            <HeatmapMap game={detail.game} state={heat} coachTeamId={blueTeamId ?? ""}>
              {view => <CoachDrawings view={view} editor={editor} surface={drawingSurface} />}
            </HeatmapMap>
            {cameraButton}
          </section>
        ) : (
          <section ref={mapArea} className="review-map" aria-label={`${tab} map`}>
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
            {cameraButton}
          </section>
        )}
        {tab === "Heatmap" ? (
          <aside ref={heatPanel} className="review-heat-side" aria-label="Heatmap filters">
            <HeatmapPanel game={detail.game} colours={colours} state={heat} />
          </aside>
        ) : tab === "Utility" ? (
          <UtilityPanel coachTeam={coachTeam} opponentTeam={opponentTeam} watch={watch} state={utility} />
        ) : tab === "Stats" ? (
          <StatsPanel ref={statsPanel} gameId={detail.game.id} rounds={detail.rounds} coachTeam={coachTeam}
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
      </SnapshotContext.Provider>
      {teamError && <p className="review-team-error" role="alert">Could not load your team colours. {teamError.message}</p>}
      <RoundBar detail={detail} colours={colours} round={round} seconds={position.seconds} showResult={showWinner}
        selectRound={selectRound} pick={picking ? heat : undefined}
        seek={(seconds) => setPosition((current) => ({ ...current, seconds }))} />
      </div>
      {evaluationView !== "closed" && (
        <EvaluationPage editor={evaluation} matchTitle={matchTitle(detail)} closing={evaluationView === "closing"}
          close={() => closeEvaluation()}
          snapshots={{
            picture: (view) => <SnapshotPicture view={view} game={pictureGame} />,
            open: openSnapshot,
            take: startPicking,
          }} />
      )}
      {snapshot.step === "picking" && (
        <SnapshotPicker mapArea={() => mapArea.current} cancel={() => stopSnapshot()}
          take={(target, pick) => takeSnapshot(target, pick, camera.current)} />
      )}
      {snapshot.step === "note" && (
        <SnapshotNote key={snapshot.taken.title} title={snapshot.taken.title} pick={snapshot.pick} prefer={snapshot.prefer}
          bounds={() => onScreen(reviewBody.current)}
          picture={<SnapshotPicture view={snapshot.taken.view} game={pictureGame} />}
          canSave={evaluation.load.state === "ready"} saving={snapshot.saving} failure={snapshot.failure}
          problem={evaluation.load.state === "failed" ? { message: evaluation.load.message, retry: evaluation.retryLoad } : null}
          save={saveSnapshot} cancel={() => stopSnapshot(snapshot.from)} />
      )}
      {savedCount > 0 && snapshot.step === "idle" && evaluationView === "closed" && (
        <SnapshotToast key={savedCount} beside={evaluationButton} open={() => { setSavedCount(0); openEvaluation(); }}
          done={() => setSavedCount(0)} />
      )}
      </div>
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
