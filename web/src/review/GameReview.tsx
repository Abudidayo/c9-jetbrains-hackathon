import { memo, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PageTitle } from "../PageTitle";
import { usePageTop } from "../usePageTop";
import { LoadingPlaceholder } from "../LoadingPlaceholder";
import { ViewBoundary } from "../ViewBoundary";
import type { KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ApiError, getGame, isHosted, writeSnapshotNote, type Answer } from "../api/client";
import type { components } from "../api/schema";
import { apiDate } from "../api/time";
import { GameListError } from "../games/MoreOnScroll";
import { useRetryableApi } from "../games/useRetryableApi";
import { HeaderSlot } from "../headerSlot";
import { getMapByName } from "../map";
import type { MapLayer } from "../map";
import { AppearanceContext, useStoredAppearance } from "../map/appearance";
import type { Appearance } from "../map/appearance";
import { MAP_SIZE, mapProjection } from "../map/projection";
import { LiveCursors } from "../live/Cursors";
import { LiveContext } from "../live/LiveContext";
import { shownDrawings } from "../live/sketches";
import { LivePeople } from "../live/People";
import { placeOf } from "../live/spot";
import { BlockPeople } from "../live/TimelinePeople";
import { useLiveReview } from "../live/useLiveReview";
import { useRoom, useWorkCopy } from "../share/room";
import { MapZoomContext, WHOLE_MAP } from "../map/zoom";
import { useMapFloor } from "../map/useMapFloor";
import { AskPanel } from "./ask/AskPanel";
import { AskPencil } from "./ask/AskPencil";
import { aboutEconomy, highlightedPlaces, highlightedSite, highlightOf, type Highlight } from "./ask/highlight";
import { HighlightBox } from "./ask/HighlightBox";
import { HighlightComposer } from "./ask/HighlightComposer";
import { suggestionsFor } from "./ask/suggestions";
import { waitsToAsk } from "./ask/useAnswers";
import { useQuestions, type AskAbout } from "./ask/useQuestions";
import { CoachDrawings } from "./draw/CoachDrawings";
import { EraseArea } from "./draw/EraseArea";
import { DrawingTools, DrawingsDropped } from "./draw/DrawingTools";
import { typingFields, useDrawingEditor, type DrawingEditor } from "./draw/useDrawingEditor";
import { EvaluationPage } from "./evaluation/EvaluationPage";
import { EvaluationPanel } from "./evaluation/EvaluationPanel";
import { sharedMatch } from "./evaluation/EvaluationShareMatch";
import { useEvaluationPlace } from "./evaluation/evaluationPlace";
import { AskDock } from "./ask/AskDock";
import { blockLimit, textLimit, useEvaluation, type SnapshotSave } from "./evaluation/useEvaluation";
import { ClearHomieDrawing, HomieLayer } from "./homie/HomieLayer";
import type { Mark } from "./homie/homieDrawings";
import { useHomieLayer } from "./homie/useHomieLayer";
import { NoteBar } from "./notebar/NoteBar";
import { HeatmapMap } from "./heatmap/HeatmapMap";
import { HeatmapPanel } from "./heatmap/HeatmapPanel";
import { shownOf } from "./heatmap/shown";
import { useHeatmapState } from "./heatmap/useHeatmapState";
import { ReplayMap } from "./ReplayMap";
import { ReviewTabs, type ReviewSide, type ReviewTab } from "./ReviewTabs";
import { RoundPlayer } from "./RoundPlayer";
import { usePlayerSettings } from "./playerSettings";
import { SettingsMenu } from "./SettingsMenu";
import { clockLabel } from "./roundClock";
import { roundTotal } from "./roundHalves";
import { roundResult } from "./roundResult";
import { RoundRoster } from "./RoundRoster";
import { heatAskedOf, heatChoiceOf, heatWords, snapshotOf, utilityChoiceOf, type MapNow } from "./snapshot/describe";
import { SnapshotCamera, SnapshotToast } from "./snapshot/SnapshotCamera";
import { SnapshotNote } from "./snapshot/SnapshotNote";
import { keepSnapshotNote, keptSnapshotNote } from "./snapshot/keptNote";
import { SnapshotPicker } from "./snapshot/SnapshotPicker";
import { SnapshotClock } from "./snapshot/SnapshotClock";
import { SnapshotPicture, type PictureGame } from "./snapshot/SnapshotPicture";
import { endPictureVisit, newPictureCache } from "./snapshot/pictureData";
import { drawnPlates, mapSquare, pickedNow, SnapshotContext, type SnapshotControls } from "./snapshot/snapshotParts";
import { isMapView, visibleViewport, type PartTarget, type Rect, type SnapshotView, type Taken } from "./snapshot/snapshotView";
import "./snapshot/snapshot.css";
import { shownPair } from "./stats/shownPair";
import { StatsMap } from "./stats/StatsMap";
import { StatsPanel } from "./stats/StatsPanel";
import { useStatsState } from "./stats/useStatsState";
import { TeamName } from "./TeamName";
import { useCoachTeam, type TeamColours } from "./useCoachTeam";
import { useMatchPlacement } from "./useMatchPlacement";
import { roundAddress, useRoundPlayback } from "./useRoundPlayback";
import { UtilityMap } from "./utility/UtilityMap";
import { useMapZoom } from "./zoom/useMapZoom";
import { ZoomControls } from "./zoom/ZoomControls";
import { UtilityPanel } from "./utility/UtilityPanel";
import { useUtilityState } from "./utility/useUtilityState";
import "./review.css";
import { InRoom } from "../share/GameRoom";
import { reviewAddress, useReviewSpot } from "../share/reviewSpot";

type GameDetail = components["schemas"]["GameDetail"];
type ReviewProps = { detail: GameDetail; team: ReturnType<typeof useCoachTeam> };
/**
 * What the browser's history keeps with a review the coach reached through a round in little homie's answer: the game
 * they came from, as they left it. On the game they go back to, `ask` opens Ask and `highlight` is what the next
 * question is about.
 */
type Visit = { ask?: boolean; highlight?: Highlight | null; back?: { name: string; to: string; visit: Visit } };

/** The way back to the game whose answer brought the coach here. */
const BackLink = ({ back: { name, to, visit } }: { back: NonNullable<Visit["back"]> }) =>
  <Link className="review-back" to={to} state={visit}>Back to {name}</Link>;

const StableTabs = memo(ReviewTabs);
const StableDrawingTools = memo(DrawingTools);
const StableCoachDrawings = memo(CoachDrawings);

const matchDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

// The match, as "North vs South - Ascent, 1 Jan 2030". It stands in place of an evaluation's title until the coach
// writes one, and is never saved as theirs (D-036).
function matchTeams({ game }: GameDetail) {
  const [first, second] = game.teams;
  return `${first?.name || "Unknown team"} vs ${second?.name || "Unknown team"}`;
}

/** The game's name in the browser's tab, history and bookmarks: its two teams and its map. */
const pageName = (detail: GameDetail) => [matchTeams(detail), detail.game.map].filter(Boolean).join(" - ");

function matchTitle(detail: GameDetail) {
  const { game } = detail;
  const teams = matchTeams(detail);
  const date = game.started_at ? matchDate.format(apiDate(game.started_at)) : null;
  const where = [game.map, date].filter(Boolean).join(", ");
  return where ? `${teams} - ${where}` : teams;
}

/**
 * Where the camera is: off, picking a part, or writing the note for what was picked. Picking says why the last pick
 * could not be taken, if it could not. The note is saving while the snapshot is on its way, and keeps why it was not
 * saved until the coach tries again.
 */
type SnapshotStep =
  | { step: "idle" }
  | { step: "picking"; problem: string | null }
  | {
    step: "note"; taken: Taken; pick: () => Rect; prefer: "left" | "right"; from: HTMLElement | null;
    saving: boolean; failure: string | null; target: PartTarget; at: Rect;
  };

/**
 * Where little homie's pencil is: off, picking what to highlight, or asking about what was picked in the board's
 * question box. Picking says why the last pick could not be highlighted, if it could not.
 */
type HighlightStep =
  | { step: "idle" }
  | { step: "picking"; problem: string | null }
  | { step: "asking"; picked: Highlight; pick: () => Rect; prefer: "left" | "right"; panel: boolean };

const characterCount = new Intl.NumberFormat("en-GB").format(textLimit);

/** Why a snapshot was not saved, in plain words. The note stays open with its text, so the coach can try again. */
function notSavedWords(result: Exclude<SnapshotSave, { saved: true }>) {
  switch (result.reason) {
    case "locked":
      return "Not saved. The evaluation was locked in.";
    case "failed":
      return result.words ? `Not saved: ${result.words}` : "Not saved. Try again.";
    case "refused":
      return "Not saved: the match service refused it";
    case "too_long":
      return `Not saved: a text is over ${characterCount} characters`;
    case "full":
      return `Not saved: the evaluation is full (${blockLimit} blocks)`;
    case "too_big":
      return "Not saved: the evaluation is too big. Remove something from it.";
    case "too_much_drawing":
      return "Not saved: too much drawing. Drag a smaller box.";
  }
}

/** The part of the window the review takes, so the note stays in it. */
function onScreen(element: HTMLElement | null): Rect {
  const viewport = visibleViewport();
  const box = element?.getBoundingClientRect();
  if (!box) return viewport;
  const left = Math.max(viewport.left, box.left);
  const top = Math.max(viewport.top, box.top);
  const right = Math.min(viewport.right, box.right);
  const bottom = Math.min(viewport.bottom, box.bottom);
  return right > left && bottom > top ? { left, top, right, bottom } : viewport;
}

// Keep the scoreline above the tabs when it would crowd the centred navigation.
const MatchHeader = memo(function MatchHeader({ detail, colours, back }: {
  detail: GameDetail; colours: TeamColours; back: Visit["back"];
}) {
  const headerSlot = useContext(HeaderSlot);
  const element = useRef<HTMLDivElement>(null);
  const placement = useMatchPlacement(headerSlot, element);
  const { game } = detail;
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
        <TeamName team={second} colours={colours} logoAfter />
      </h1>
      {back && <BackLink back={back} />}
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
  const { viewFrom } = useContext(AppearanceContext);
  const active = tab === "Replay";
  const navigate = useNavigate();
  const location = useLocation();
  // Read once: how the coach got here stays the same while they are in this game.
  const [visit] = useState(() => (location.state ?? {}) as Visit);
  const [address] = useSearchParams();
  const [settings, setSettings] = usePlayerSettings();
  const playback = useRoundPlayback(detail.game.id, detail.rounds, address, settings);
  const { round, index, seconds, duration, request, start, pause } = playback;
  useReviewSpot(detail.game.id, round?.number, seconds);
  const drawingSurface = useRef<SVGRectElement>(null);
  const eraseArea = useRef<HTMLDivElement>(null);
  const returnToMap = useCallback(() => drawingSurface.current?.focus(), []);
  // What the coach highlighted with little homie's pencil: the one in the question box, or else the one the next
  // question is about. An area of the map stays marked on the map, as on the board.
  const [highlightStep, setHighlightStep] = useState<HighlightStep>({ step: "idle" });
  const [highlight, setHighlight] = useState<Highlight | null>(visit.highlight ?? null);
  const marked = highlightStep.step === "asking" ? highlightStep.picked : highlight;
  const markedRegion = marked && isMapView(marked.view) ? marked.view.region : null;
  const floor = useMapFloor(detail.game.map);
  // Little homie's own layer over the coach's drawings, and how many facts of the last answer it has marked so far. The
  // answer shows each fact as it is marked.
  const { layer: homieLayer, play: playMarks, show: showPlan, clear: clearHomie } = useHomieLayer();
  const [marking, setMarking] = useState<{ answer: Answer; facts: number } | null>(null);
  const revealed = marking && marking.answer === questions.latest ? marking.facts : 0;
  const markAnswer = useCallback((answer: Answer) => {
    // Two facts about one place have the same ring and name, which are drawn once.
    const drawn = new Set<string>();
    const isNew = (mark: Mark) => drawn.size < drawn.add(JSON.stringify(mark)).size;
    playMarks((answer.claims ?? []).map(({ marks }) => marks.filter(isNew)), {
      onStep: (step) => setMarking({ answer, facts: step + 1 }),
    });
  }, [playMarks]);
  const drawingLayer = useCallback<MapLayer>(view => (
    <>
      <StableCoachDrawings view={view} editor={editor} floor={floor} surface={drawingSurface} eraseArea={eraseArea} />
      {markedRegion && <HighlightBox region={markedRegion} view={view} />}
      <HomieLayer layer={homieLayer} view={view} mapName={detail.game.map} />
    </>
  ), [editor, markedRegion, floor, homieLayer, detail.game.map]);
  // What the right-hand panel shows over the view's own panel: the evaluation or little homie, or nothing.
  const [side, setSide] = useState<ReviewSide | null>(visit.ask || waitsToAsk(detail.game.id) ? "Ask" : null);
  const copy = useWorkCopy(detail.game.id);
  const { canEdit } = useRoom();
  // A note the coach left open, or left while it was saving, opens again as it was.
  const [keptAtStart] = useState(() => keptSnapshotNote(copy));
  const [snapshotStep, setSnapshot] = useState<SnapshotStep>(() => {
    const kept = keptAtStart;
    return kept ? {
      step: "note", taken: kept.taken, pick: pickedNow(kept.target, kept.at, null, () => mapArea.current),
      prefer: kept.prefer, from: null, saving: Boolean(kept.saving), failure: null, target: kept.target, at: kept.at,
    } : { step: "idle" };
  });
  // Changed to Can view, the camera is away as for any viewer. A note being written waits, with its words, for Can edit,
  // and for the pencil to be done if it was used meanwhile.
  if (!canEdit && snapshotStep.step === "picking") setSnapshot({ step: "idle" });
  const snapshot: SnapshotStep = canEdit && highlightStep.step === "idle" ? snapshotStep : { step: "idle" };
  const keptNote = keptSnapshotNote(copy);
  // A note that closes is no longer kept. One open when the coach leaves the review stays for their return.
  useEffect(() => {
    if (snapshotStep.step !== "note") keepSnapshotNote(copy, null);
  }, [copy, snapshotStep.step]);
  // The camera's step as last drawn, so a note that is saving is never closed.
  const snapshotNow = useRef(snapshot);
  useLayoutEffect(() => {
    snapshotNow.current = snapshot;
  });
  // Each save shows "Saved to Evaluation" afresh. Zero: nothing to say.
  const [savedCount, setSavedCount] = useState(0);
  const toastDone = useCallback(() => setSavedCount(0), []);
  // Write while you watch: the note bar over the player on the Replay, for someone who can edit (D-069).
  const noteBarShown = canEdit && active && settings.noteBar;
  // The evaluation is read as soon as the camera or the note bar is used, so what they add can be saved to it.
  const evaluation = useEvaluation(detail.game.id, side === "Evaluation" || snapshot.step !== "idle" || noteBarShown);
  const camera = useRef<HTMLButtonElement>(null);
  const noteField = useRef<{ focus: () => void }>(null);
  const pencil = useRef<HTMLButtonElement>(null);
  const focusPencil = useRef(false);
  useEffect(() => {
    if (highlightStep.step !== "idle" || !focusPencil.current) return;
    focusPencil.current = false;
    // A note that waited for the pencil keeps the keyboard.
    if (snapshotNow.current.step !== "note") pencil.current?.focus({ preventScroll: true });
  }, [highlightStep.step]);
  const mapArea = useRef<HTMLElement>(null);
  // The map's zoom, kept for the game across its rounds and tabs (D-067). A drag on an empty spot moves the zoomed map
  // with the Move tool; with a drawing tool, Space or the middle button does.
  const mapStage = useRef<HTMLDivElement>(null);
  const zoom = useMapZoom(mapStage, !editor.enabled || editor.tool === "Move");
  // The drawings shown and edited are those of the place on screen: the round on the Replay, else the tab (D-068).
  const { setPlace } = editor;
  useLayoutEffect(() => setPlace(placeOf(tab, round?.number)), [setPlace, tab, round?.number]);
  const projection = useMemo(() => {
    const map = getMapByName(detail.game.map);
    return map ? mapProjection(map, viewFrom) : null;
  }, [detail.game.map, viewFrom]);
  // A press of Space while it moves the map plays or pauses when let go, unless the map was moved.
  const spaceToggle = useRef(false);
  const reviewBody = useRef<HTMLDivElement>(null);
  // The match data behind snapshot pictures, asked for once per visit to the review. A game read again (a re-import)
  // is asked for afresh on the next visit.
  const [pictureCache] = useState(newPictureCache);
  useEffect(() => () => endPictureVisit(pictureCache), [pictureCache]);
  const { flush: flushEvaluation } = evaluation;
  const evaluationButton = useRef<HTMLButtonElement>(null);
  const evaluationPanel = useRef<HTMLDivElement>(null);
  const askTab = useRef<HTMLButtonElement>(null);
  // The panel steps aside while the camera or the pencil is used, so the view's own panel under it can be picked. It
  // shows again as it was once they are done.
  // A panel picked while a note is open shows beside the note.
  const [sideOverNote, setSideOverNote] = useState<Taken | null>(null);
  const picking = snapshot.step === "picking" || highlightStep.step !== "idle"
    || (snapshot.step === "note" && snapshot.taken !== sideOverNote);
  const showAsk = side === "Ask" && !picking;
  const showEvaluation = side === "Evaluation" && !picking;
  // Leaving the evaluation sends any typing still waiting to be saved. Leaving Ask keeps it closed when the page is
  // read again after a visit to another game.
  const changeSide = useCallback((next: ReviewSide | null) => {
    if (side === "Evaluation" && next !== "Evaluation") flushEvaluation();
    if (side === "Ask" && next !== "Ask" && visit.ask) {
      void navigate(location, { replace: true, state: { ...location.state, ask: false } });
    }
    // The page the toast points to is open, so the toast has nothing more to say.
    if (next === "Evaluation") setSavedCount(0);
    if (next && snapshotNow.current.step === "note") setSideOverNote(snapshotNow.current.taken);
    setSide(next);
  }, [side, flushEvaluation, visit.ask, navigate, location]);
  const [evaluationOpening, setEvaluationOpening] = useState(0);
  const openEvaluation = useCallback(() => {
    changeSide("Evaluation");
    setEvaluationOpening((count) => count + 1);
  }, [changeSide]);
  // On a phone the editor is below the map. Bring it into view without focusing a text field.
  useLayoutEffect(() => {
    if (evaluationOpening && window.matchMedia?.("(max-width: 760px)").matches) {
      evaluationPanel.current?.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [evaluationOpening]);
  // Closed, beside the map, or filling the review: readable and settable from outside the evaluation.
  const evaluationPlace = useEvaluationPlace(side === "Evaluation", open => changeSide(open ? "Evaluation" : null));
  const selectTab = useCallback((next: ReviewTab) => {
    if (next !== "Replay") pause();
    setTab(next);
    changeSide(null);
  }, [pause, setTab, changeSide]);
  const askOpener = useRef<HTMLButtonElement>(null);
  const askField = useRef<HTMLInputElement>(null);
  const bringAskIntoFocus = useCallback(() => {
    const field = askField.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    const { top, bottom } = field.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) field.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, []);
  const [typing, setTyping] = useState(false);
  // Opening Ask puts the cursor in its question box; showing it again after the pencil leaves the focus where it is,
  // and so does passing over its tab with the arrow keys.
  const askOpen = side === "Ask";
  const keepFocus = useRef(false);
  const selectSide = useCallback((next: ReviewSide, byArrow: boolean) => {
    keepFocus.current = byArrow;
    if (next === "Evaluation" && !byArrow) openEvaluation();
    else changeSide(next);
  }, [changeSide, openEvaluation]);
  useEffect(() => {
    if (askOpen && !keepFocus.current) bringAskIntoFocus();
    keepFocus.current = false;
  }, [askOpen, bringAskIntoFocus]);
  // A question asked from the pencil's box moves the focus to Ask, open or not before.
  const focusAsk = useRef(false);
  useEffect(() => {
    if (!showAsk || !focusAsk.current) return;
    focusAsk.current = false;
    bringAskIntoFocus();
  }, [showAsk, bringAskIntoFocus]);
  const coachTeam = detail.game.teams.find((team) => team.id === blueTeamId);
  const opponentTeam = detail.game.teams.find((team) => team.id !== blueTeamId);
  // The replay's key sits in the settings pop-up, so the map has the room above it.
  const [mapKey, setMapKey] = useState<HTMLElement | null>(null);
  // With Pick rounds on, the player picks rounds for the heat instead of choosing one to replay.
  const pickingRounds = tab === "Heatmap" && heat.picking;
  // The tab that gets the focus once it is on screen: the button that took the coach there is gone.
  const focusTab = useRef<ReviewTab | null>(visit.back ? "Replay" : null);
  // The side panel of the Utility, Stats or Heatmap tab: only one is on screen at a time.
  const sidePanel = useRef<HTMLElement>(null);
  const sideColumn = useRef<HTMLDivElement>(null);
  const economy = tab === "Stats" && stats.view === "Economy";
  const retryView = tab === "Heatmap" ? heat.retry
    : tab === "Utility" ? utility.retry
      : tab === "Stats" ? (economy ? stats.retryEconomy : stats.retryDuels)
        : playback.retryRound;
  // The Economy view shows each team’s loadout. The winner of the same round would read as the buy's result.
  const showWinner = !economy;

  // Little homie on the map closes Ask as it opened it, and keeps the focus.
  function closeAsk() {
    changeSide(null);
    askOpener.current?.focus();
  }

  const spikeEnding = showWinner && round && duration !== null && seconds >= duration
    ? roundResult(round, detail.game.teams).spikeEnding
    : undefined;
  const frame = spikeEnding ? { ...playback.frame, spike: { kind: spikeEnding } } : playback.frame;

  // Puts the round bar on a moment in a round, never past the recorded end of that round. A round not in the record
  // leaves the bar where it is.
  function goTo(roundNumber: number, seconds: number) {
    playback.jumpTo(detail.rounds?.findIndex((item) => item.number === roundNumber) ?? -1, seconds);
  }

  // Open the Replay at a moment in a round.
  function watch(roundNumber: number, seconds: number) {
    goTo(roundNumber, seconds);
    focusTab.current = "Replay";
    setTab("Replay");
    changeSide(null);
  }

  // The Economy chart picks a round by its number. It goes through the playback, as the round bar does, so both
  // choose rounds the same way.
  const { selectRound: selectRoundIndex } = playback;
  const selectRound = useCallback((roundNumber: number) => {
    selectRoundIndex(detail.rounds?.findIndex((item) => item.number === roundNumber) ?? -1);
  }, [detail.rounds, selectRoundIndex]);

  // The button that was pressed is gone. Land on the tab, so the next Tab key reaches the map.
  useEffect(() => {
    if (focusTab.current !== tab || side) return;
    focusTab.current = null;
    document.getElementById(`tab-${tab}`)?.focus();
  }, [tab, side]);

  function onPlaybackKeyDown(event: KeyboardEvent | globalThis.KeyboardEvent) {
    const target = event.target instanceof Element ? event.target : null;
    const nativeEvent = "nativeEvent" in event ? event.nativeEvent : event;
    if (target?.closest(typingFields) || event.defaultPrevented || nativeEvent.isComposing
      || event.altKey || event.ctrlKey || event.metaKey) return;
    // The review tabs, the round choices and the time slider use the arrow keys themselves.
    const ownArrows = target?.closest("input, [role='tab']");
    switch (event.key) {
      case " ": case "Spacebar":
        if (target?.closest("button, a[href], summary, input:not([type='range']), [role='button'], [role='link']")) return;
        if (event.repeat) break;
        if (zoom.spaceMoves()) spaceToggle.current = true;
        else playback.toggle();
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
    // focus. Keys pressed in the Utility, Stats or Heatmap panel, or in the evaluation, are the panel's own.
    if (snapshot.step !== "idle" || highlightStep.step !== "idle"
      || (event.target instanceof Node && (sidePanel.current?.contains(event.target)
        || evaluationPanel.current?.contains(event.target)))) return;
    if (zoom.onKeyDown(event)) return;
    editor.onKeyDown(event);
    if (active) onPlaybackKeyDown(event);
  }

  const onSpaceUp = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== " " || !spaceToggle.current) return;
    spaceToggle.current = false;
    if (!zoom.spaceMoved() && active) playback.toggle();
  });
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => onSpaceUp(event);
    document.addEventListener("keyup", listener);
    return () => document.removeEventListener("keyup", listener);
  }, []);

  const onBodyKeyDown = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.target === document.body) onKeyDown(event);
  });
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => onBodyKeyDown(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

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
    } else if (tab === "Stats" && stats.view === "Duels") {
      // The fights the Stats map shows: the cell pointed at, or else the open one.
      const shown = shownPair(stats, detail.game, detail.rounds, coachTeam?.id, opponentTeam?.id);
      shows = shown
        ? { kind: "stats_map", stats: "duels", pair: { row_player_id: shown.pair.row, col_player_id: shown.pair.col },
          words: `${shown.names} fights` }
        : { kind: "stats_map", stats: "duels", pair: null, words: "" };
    } else if (tab === "Stats" && round) {
      // Economy: every kill in the round bar's round.
      shows = { kind: "stats_map", stats: "economy", words: `kills in round ${round.number}` };
    } else if (tab !== "Stats" && round) {
      shows = { kind: "replay_map", round_number: round.number, seconds };
    } else return null;
    const square = mapSquare(mapArea.current);
    const unit = square ? MAP_SIZE / square.size : 1;
    // A drawing someone else is carrying is taken where it shows, not where it was saved.
    const drawings = shownDrawings(live, editor.place, editor.drawings);
    return { mapName: detail.game.map, viewFrom, unit, floor, drawings, plates: drawnPlates(mapArea.current), shows };
  }

  function reviewNow() {
    const moment = round ? { round_number: round.number, seconds } : null;
    return { map: mapNow(), heatmap: heatChoiceOf(heat), utility: utilityChoiceOf(utility, opponentTeam?.id ?? coachTeam?.id), moment };
  }

  // A note with words in it, or on its way, also one put away for Can edit, is never thrown away. It holds words while
  // it is kept for the coach's return.
  function holdsNote() {
    return snapshotStep.step === "note" && (snapshotStep.saving || keptSnapshotNote(copy)?.taken === snapshotStep.taken);
  }

  // Another snapshot waits for such a note: the keyboard goes back to it. One waiting for the pencil comes back.
  function keepsNote() {
    if (!holdsNote()) return false;
    if (snapshot.step === "note") noteField.current?.focus();
    else if (canEdit) setHighlightStep({ step: "idle" });
    return true;
  }

  // `at` is where the pick is on screen and `part` its element, if it has one, so the note can find it again.
  function takeSnapshot(target: PartTarget, at: Rect, part: Element | null, from: HTMLElement | null) {
    if (keepsNote()) return;
    const taken = snapshotOf(target, reviewNow());
    // What can't be taken says why, and the coach can still pick something else.
    if ("why" in taken) {
      setSnapshot({ step: "picking", problem: taken.why });
      return;
    }
    setSnapshot({
      step: "note", taken, pick: pickedNow(target, at, part, () => mapArea.current),
      prefer: target.part === "map" ? "right" : "left", from, saving: false, failure: null, target, at,
    });
  }

  // The replay stops while the coach picks, so the snapshot keeps the moment on screen.
  function startPicking() {
    if (keepsNote()) return;
    pause();
    setSavedCount(0);
    setHighlightStep({ step: "idle" });
    setSnapshot({ step: "picking", problem: null });
  }

  // What the review shows now, in the words the Ask panel puts under a highlight: "Replay: round 4, 0:32". A player's
  // small Heatmap, or the block of all of them, is about that player or the whole team, whoever the big map shows.
  function viewWords(target: PartTarget) {
    if (tab === "Utility") return `Utility: ${utilityChoiceOf(utility, opponentTeam?.id ?? coachTeam?.id).words}`;
    if (tab === "Heatmap") {
      const choice = heatChoiceOf(heat);
      if (target.part === "heat_player") return `Heatmap: ${heatWords({ ...choice, player_id: target.playerId }, target.name)}`;
      if (target.part === "heat_players") return `Heatmap: ${heatWords({ ...choice, player_id: null }, target.name)}`;
      const { who } = shownOf(heat.answer.data ?? heat.answer.roster, heat, detail.game.teams);
      return `Heatmap: ${heatWords(choice, who)}`;
    }
    if (tab === "Stats") return `Stats: ${stats.view}${economy && round ? `, round ${round.number}` : ""}`;
    return round ? `Replay: round ${round.number}, ${clockLabel(seconds)}` : "Replay";
  }

  // Little homie's pencil: the replay stops while the coach highlights, as for the camera.
  function startHighlighting() {
    if (canEdit && keepsNote()) return;
    pause();
    setSavedCount(0);
    if (!holdsNote()) setSnapshot({ step: "idle" });
    setHighlightStep({ step: "picking", problem: null });
  }

  // The pencil takes the focus back once it is on screen again: it steps away while the question box is open.
  function stopHighlighting() {
    setHighlightStep({ step: "idle" });
    focusPencil.current = true;
  }

  // What can't be highlighted says why, and the coach can pick something else.
  function takeHighlight(target: PartTarget, at: Rect, part: Element | null) {
    const picked = highlightOf(target, reviewNow(), part?.getAttribute("data-snapshot-label") ?? "", viewWords(target));
    if ("why" in picked) {
      setHighlightStep({ step: "picking", problem: picked.why });
      return;
    }
    setHighlightStep({
      step: "asking", picked, pick: pickedNow(target, at, part, () => mapArea.current),
      prefer: target.part === "map" ? "right" : "left", panel: target.part !== "map",
    });
  }

  // Leaving the question box keeps the highlight for the next question while Ask is open, as on the board. Otherwise
  // the one before it stays.
  function cancelHighlight() {
    if (highlightStep.step === "asking" && askOpen) setHighlight(highlightStep.picked);
    stopHighlighting();
  }

  // What little homie is told with a question: the highlighted places, and the view that was highlighted or else the
  // one on screen. A tab with nothing to show on its map sends no view. The coach's drawings stay here.
  function askAbout(about: Highlight | null): AskAbout {
    const shown = about ?? snapshotOf({ part: "map" }, reviewNow());
    const view = "view" in shown ? shown.view : null;
    return {
      team_id: blueTeamId ?? "",
      highlighted: about ? highlightedPlaces(detail.game.map, about) : [],
      view: view && "drawings" in view ? { ...view, drawings: [] } : view,
    };
  }

  function forgetHighlight() {
    setHighlight(null);
    clearHomie();
    // Nor is it there again when the page is read again after a visit to another game.
    if (visit.highlight) void navigate(location, { replace: true, state: { ...location.state, highlight: null } });
  }

  // A round behind an answer opens in Replay with Ask still open, so the coach can go through them one by one.
  function openAnswerRound(roundNumber: number, at: number | null, otherGameId?: string) {
    if (otherGameId !== undefined) {
      // This game keeps its round, time and Ask in the history, so the browser's Back lands there as the link does.
      // The rest of its address stays, such as the shared game it is.
      const to = reviewAddress(detail.game.id, location.pathname, location.search);
      const here: Visit = { ...visit, ask: true, highlight };
      void navigate(to, { replace: true, state: here });
      void navigate(roundAddress(otherGameId, roundNumber, at), {
        state: { back: { name: matchTitle(detail), to, visit: here } } satisfies Visit,
      });
      return;
    }
    // zero-ok: the round bar's start, not a count. A round with no recorded moment opens there.
    goTo(roundNumber, at ?? 0);
    setTab("Replay");
    showMap();
  }

  // On a tablet or a phone the map is above Ask and the evaluation, and can be out of sight when something in an answer
  // changes it, or when take control closes the evaluation.
  function showMap() {
    // After the panel it changes to has its place on the page.
    requestAnimationFrame(() => mapArea.current?.scrollIntoView?.({ block: "nearest" }));
  }

  // The panel behind an answer is under Ask, so Ask closes. Its button brings the conversation back.
  function openAnswerView(view: SnapshotView) {
    openSnapshot(view);
  }

  // A question from the box goes to Ask with what was highlighted, and Ask opens on it.
  function askAboutHighlight(question: string) {
    if (highlightStep.step !== "asking" || !questions.canAsk || questions.asking) return;
    questions.ask(question, highlightStep.picked, askAbout(highlightStep.picked));
    setHighlight(highlightStep.picked);
    setHighlightStep({ step: "idle" });
    changeSide("Ask");
    focusAsk.current = true;
  }

  // Leaving the note or the picking puts the focus back on what started it.
  function stopSnapshot(from: HTMLElement | null = null) {
    if (snapshotNow.current.step === "note" && snapshotNow.current.saving) return;
    setSnapshot({ step: "idle" });
    (from?.isConnected ? from : camera.current)?.focus({ preventScroll: true });
  }

  // "Saved to Evaluation" shows only once the snapshot is saved. Until then the note stays open; if it was not saved,
  // the note keeps its text and says why.
  async function saveSnapshot(note: string, byLittleHomie: boolean) {
    if (snapshot.step !== "note" || snapshot.saving) return;
    const open = snapshot;
    setSnapshot({ ...open, saving: true, failure: null });
    const saving = evaluation.addSnapshot(
      { view: open.taken.view, title: open.taken.title, note, note_by_little_homie: byLittleHomie },
      evaluation.evaluation.status === "Done",
    );
    // A note the coach leaves the review with comes back saving until this save is done.
    const kept = keptSnapshotNote(copy);
    if (kept?.taken === open.taken) keepSnapshotNote(copy, { ...kept, saving });
    const result = await saving;
    // The note can't be closed while it is saving, so it is still open.
    if (result.saved) {
      // Also when the coach left the review while it was on its way.
      keepSnapshotNote(copy, null);
      // The evaluation shows it straight away when it is the panel on screen.
      if (side !== "Evaluation") setSavedCount((count) => count + 1);
      setSnapshot({ step: "idle" });
      (open.from?.isConnected ? open.from : camera.current)?.focus({ preventScroll: true });
      return;
    }
    // Not saved: a note that comes back has its words again, to save.
    const left = keptSnapshotNote(copy);
    if (left?.saving === saving) keepSnapshotNote(copy, { ...left, saving: undefined });
    setSnapshot({ ...open, saving: false, failure: notSavedWords(result) });
  }

  // Back to where a snapshot came from: its tab, round and moment, and its filters, as far as the review has them.
  function openSnapshot(view: SnapshotView, focus = true) {
    let next: ReviewTab;
    switch (view.kind) {
      case "replay_map":
        goTo(view.round_number, view.seconds);
        next = "Replay";
        break;
      case "round_team":
        goTo(view.round_number, view.seconds);
        next = "Replay";
        break;
      case "utility_map":
      case "utility_choice":
      case "utility_places":
        utility.restore(view.utility);
        next = "Utility";
        break;
      case "heat_map":
      case "heat_player":
      case "heat_players":
      case "heat_notes":
        heat.restore(view.heatmap);
        next = "Heatmap";
        break;
      case "duels_table":
        stats.setView("Duels");
        next = "Stats";
        break;
      case "economy_chart":
        stats.setView("Economy");
        next = "Stats";
        break;
      case "duel":
        stats.setView("Duels");
        stats.setOpenPair({ row: view.row_player_id, col: view.col_player_id });
        next = "Stats";
        break;
      case "economy_team":
      case "economy_player":
        stats.setView("Economy");
        goTo(view.round_number, 0);
        next = "Stats";
        break;
      case "stats_map":
        if (view.pair) {
          stats.setView("Duels");
          stats.setPointedPair(undefined);
          stats.setOpenPair({ row: view.pair.row_player_id, col: view.pair.col_player_id });
        } else stats.setView("Economy");
        next = "Stats";
        break;
    }
    // The round bar goes back to where it was too, on the tabs that keep it.
    if ("moment" in view && view.moment) goTo(view.moment.round_number, view.moment.seconds);
    // A picture of the map, a box too, opens on the whole map, so what it shows is in sight (D-037).
    if (isMapView(view)) zoom.store.set(WHOLE_MAP);
    // Only the Replay has a clock, so a round that is playing stops there, as it does when a tab is picked.
    if (next !== "Replay") pause();
    if (focus) focusTab.current = next;
    setTab(next);
    changeSide(null);
    if (focus && next === tab && !side) document.getElementById(`tab-${next}`)?.focus();
  }

  // A note that opens again comes with the review back where its snapshot was, so the coach sees what it is about. One
  // that was saving when the coach left closes once saved, or says why it was not and keeps its words. This holds too
  // while the note is put away, for Can view or the pencil, so it never comes back still saving.
  const keptSaveDone = useEffectEvent((taken: Taken, result: SnapshotSave) => {
    const now = snapshotStep;
    if (now.step !== "note" || now.taken !== taken) return;
    if (!result.saved) {
      setSnapshot({ ...now, saving: false, failure: notSavedWords(result) });
      return;
    }
    if (side !== "Evaluation") setSavedCount((count) => count + 1);
    setSnapshot({ step: "idle" });
  });
  const reopenKept = useEffectEvent((view: SnapshotView) => openSnapshot(view, false));
  useEffect(() => {
    if (!keptAtStart) return;
    reopenKept(keptAtStart.taken.view);
    let here = true;
    void keptAtStart.saving?.then((result) => here && keptSaveDone(keptAtStart.taken, result));
    return () => { here = false; };
  }, [keptAtStart]);

  const controls: SnapshotControls = {
    picking: snapshot.step === "picking",
    take: (target, part, from) => {
      const element = part ?? from;
      takeSnapshot(target, element?.getBoundingClientRect() ?? onScreen(reviewBody.current), element, from);
    },
  };
  // Only a team that is really the coach's: with none, both names stay out of a public link (D-042).
  const publicMatch = useMemo(() => sharedMatch(detail.game, matchTitle(detail), team.homeTeamId),
    [detail, team.homeTeamId]);
  const pictureGame: PictureGame = useMemo(() => ({ detail, coachTeamId: blueTeamId, colours, cache: pictureCache }),
    [detail, blueTeamId, colours, pictureCache]);
  const cameraButton = (
    <SnapshotCamera ref={camera} on={snapshot.step === "picking"} off={highlightStep.step === "asking"}
      toggle={() => snapshot.step === "picking" ? stopSnapshot() : startPicking()} />
  );
  // The pencil steps away while the camera is used or the question box is open, as on the board.
  const pencilButton = (
    <AskPencil ref={pencil} on={highlightStep.step === "picking"} off={snapshot.step !== "idle" || highlightStep.step === "asking"}
      toggle={() => highlightStep.step === "picking" ? stopHighlighting() : startHighlighting()} />
  );

  // In a shared game: this page's spot goes to the others, and take control brings the review to theirs.
  const utilityTeamId = opponentTeam?.id ?? coachTeam?.id;
  // The filters asked for, not the ones still drawn while their answer is counted.
  const utilityChoice = useMemo(() => utilityChoiceOf(utility, utilityTeamId, { asked: true }).choice, [utility, utilityTeamId]);
  const heatChoice = useMemo(() => heatAskedOf(heat), [heat]);
  const live = useLiveReview({
    gameId: detail.game.id, rounds: detail.rounds, tab, roundIndex: index, roundNumber: round?.number ?? null, seconds,
    duration, playing: playback.playing, running: playback.running, roundFailed: request.error !== null,
    speed: playback.speed, evaluation: evaluationPlace.place,
    askOpen: side === "Ask", utility: tab === "Utility" ? utilityChoice : null, heatmap: tab === "Heatmap" ? heatChoice : null,
    stats: tab === "Stats" ? {
      view: stats.view, pair: stats.openPair ? { row_player_id: stats.openPair.row, col_player_id: stats.openPair.col } : null,
    } : null,
    zoom: zoom.store, mapStage, projection,
    catchUpEvaluation: evaluation.catchUp, readEvaluation: evaluation.refresh,
    apply: {
      tab: (next) => { if (next !== "Replay") pause(); setTab(next); },
      moment: playback.follow, speed: playback.setSpeed, nudge: playback.setNudge,
      utility: utility.restore, heatmap: heat.restore,
      stats: ({ view, pair }) => {
        stats.setView(view);
        stats.setOpenPair(pair ? { row: pair.row_player_id, col: pair.col_player_id } : undefined);
      },
      evaluation: (place) => {
        evaluationPlace.setPlace(place);
        if (place !== "closed") setEvaluationOpening((count) => count + 1);
        // On a phone the page was scrolled down to the evaluation, below the map.
        else showMap();
      },
    },
  });

  const sideShown = showEvaluation ? "Evaluation" : showAsk ? "Ask" : null;
  const covered = sideShown !== null;
  const settingsMenu = (
    <SettingsMenu change={getMapByName(detail.game.map) ? setAppearance : undefined}
      keyList={tab === "Replay" ? setMapKey : undefined} settings={settings} setSettings={setSettings}
      slow={playback.speed === 0.5} setSlow={playback.setSlow}
      dropKnown={typeof round?.clock?.barriers_drop === "number"} noteBar={canEdit && active} />
  );

  return (
    <LiveContext value={live}>
    <div className="game-review" onKeyDown={onKeyDown}>
      <MatchHeader key={detail.game.id} detail={detail} colours={colours} back={visit.back} />
      {live && <LivePeople room={live} />}
      {live && <LiveCursors room={live} places={{ map: mapArea, stage: mapStage, side: sideColumn, zoom: zoom.store, projection }} />}
      <StableTabs view={tab} side={side} selectView={selectTab} selectSide={selectSide}
        evaluationButton={evaluationButton} askButton={askTab} />
      <div ref={reviewBody} className="review-body">
      <SnapshotContext.Provider value={canEdit ? controls : null}>
      <div id="review-panel" role="tabpanel" aria-labelledby={`tab-${side ?? tab}`} tabIndex={0} className="review-grid"
        data-side={sideShown ?? undefined}>
        {/* Under the evaluation's full page, the map and the round player keep their place but can't be reached. */}
        <div className="review-mapcol" inert={showEvaluation && evaluationPlace.full}>
          <section ref={mapArea} className="review-map" aria-label={tab === "Heatmap" ? "Heat map" : `${tab} map`}>
            <div ref={mapStage} className="review-map-stage" {...zoom.stageProps}>
              <MapZoomContext value={zoom.store}>
              <ViewBoundary resetKey={tab === "Stats" ? stats.view : tab} onRetry={retryView}>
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
                    seconds={seconds} request={request} blueTeamId={blueTeamId} glide={playback.glide} keySlot={{ element: mapKey }}>
                    {drawingLayer}
                  </ReplayMap>
                )}
              </ViewBoundary>
              </MapZoomContext>
            </div>
            <ZoomControls zoom={zoom} />
            {canEdit && <StableDrawingTools editor={editor} returnToMap={returnToMap} />}
            {!canEdit && editor.dropped && <DrawingsDropped />}
            <ClearHomieDrawing layer={homieLayer} clear={() => { clearHomie(); returnToMap(); }} />
            {canEdit && <EraseArea editor={editor} area={eraseArea} />}
            <AskDock ref={askOpener} open={showAsk} toggle={showAsk ? closeAsk : () => changeSide("Ask")}
              state={questions.homie({ revealed, asksSoon: highlightStep.step !== "idle" || (showAsk && typing) })}>
              {canEdit && cameraButton}
              {pencilButton}
            </AskDock>
          </section>
          <ViewBoundary>
            {/* Changed to Can view, it is away with what was typed, as when the Replay is not open. */}
            <NoteBar gameId={detail.game.id} shown={canEdit && active} open={settings.noteBar}
              now={round ? { round_number: round.number, seconds } : null}
              add={evaluation.addNote} blocks={evaluation.evaluation.blocks} loaded={evaluation.load.state === "ready"}
              save={evaluation.save} retry={evaluation.flush}
              locked={evaluation.evaluation.status === "Done"} evaluationShown={showEvaluation} />
          </ViewBoundary>
          <ViewBoundary resetKey={tab === "Stats" ? stats.view : tab} onRetry={retryView}>
            <RoundPlayer detail={detail} colours={colours} playback={playback} settings={settings}
              selectRoundNumber={selectRound} tab={tab} showResult={showWinner} pick={pickingRounds ? heat : undefined}
              askedToPick={heat.askedToPick} economy={stats.economy} settingsMenu={settingsMenu}
              noteBar={canEdit ? { on: settings.noteBar, toggle: () => setSettings({ ...settings, noteBar: !settings.noteBar }) } : undefined} />
          </ViewBoundary>
          {teamError && <p className="review-team-error form-error" role="alert">Team colours didn't load. {teamError.message}</p>}
        </div>
        <div ref={sideColumn} className="review-side-column">
          <div className="review-view-panel" hidden={covered} inert={covered}>
            <ViewBoundary key={tab} onRetry={retryView}>
              {tab === "Heatmap" ? (
                <aside ref={sidePanel} className="review-heat-side" aria-label="Heatmap filters">
                  <HeatmapPanel game={detail.game} colours={colours} state={heat} covered={covered} />
                </aside>
              ) : tab === "Utility" ? (
                <UtilityPanel ref={sidePanel} coachTeam={coachTeam} opponentTeam={opponentTeam} watch={watch} state={utility} />
              ) : tab === "Stats" ? (
                <StatsPanel ref={sidePanel} gameId={detail.game.id} rounds={detail.rounds} coachTeam={coachTeam}
                  opponentTeam={opponentTeam} selectedRound={round?.number} selectRound={selectRound}
                  watch={watch} state={stats} />
              ) : (
                <aside className="review-side" aria-label="Round details">
                  <RoundRoster round={round} rounds={roundTotal(detail)} frame={frame} teams={detail.game.teams}
                    colours={colours} seconds={seconds} hasSamples={Boolean(request.data?.players?.length)}
                    loading={request.loading} abilities={request.data?.abilities}
                    retry={request.error ? () => {
                      document.getElementById("review-panel")?.focus({ preventScroll: true });
                      playback.retryRound();
                    } : undefined} />
                </aside>
              )}
            </ViewBoundary>
          </div>
          <ViewBoundary resetKey={showAsk ? "open" : "closed"}>
            <AskPanel open={showAsk} economy={economy} work={questions} field={askField} onTyping={setTyping}
              highlight={highlight} clearHighlight={forgetHighlight}
              picture={(view) => <SnapshotPicture view={view} game={pictureGame} />}
              about={askAbout} gameId={detail.game.id} mapName={detail.game.map}
              openRound={openAnswerRound} openView={openAnswerView} revealed={revealed} onAnswer={markAnswer} showOnMap={(marks) => { showPlan(marks); showMap(); }} />
          </ViewBoundary>
          {/* Out of sight while the camera is used, and as it was after: its place on the page, and a removal to undo. */}
          {side === "Evaluation" && (
            <EvaluationPanel ref={evaluationPanel} hidden={!showEvaluation} full={evaluationPlace.full}
              leaveFull={() => evaluationPlace.setFull(false)}>
              <ViewBoundary>
                <EvaluationPage editor={evaluation} matchTitle={publicMatch.title} match={publicMatch}
                  full={evaluationPlace.full} setFull={evaluationPlace.setFull}
                  onWriting={live ? (block) => live.setTyping(block) : undefined}
                  besideBlock={live ? (block) => <BlockPeople block={block} /> : undefined}
                  openMoment={(moment) => evaluationPlace.afterShrink(() => watch(moment.round_number, moment.seconds))}
                  snapshots={{
                    picture: (view) => <SnapshotPicture view={view} game={pictureGame} />,
                    clock: (view) => <SnapshotClock view={view} rounds={detail.rounds} />,
                    open: (view) => evaluationPlace.afterShrink(() => openSnapshot(view)),
                    take: startPicking,
                  }} />
              </ViewBoundary>
            </EvaluationPanel>
          )}
        </div>
      </div>
      </SnapshotContext.Provider>
      {snapshot.step === "picking" && (
        <SnapshotPicker mapArea={() => mapArea.current} review={() => reviewBody.current} cancel={() => stopSnapshot()} problem={snapshot.problem}
          take={(target, at, part) => takeSnapshot(target, at, part, camera.current)} />
      )}
      {highlightStep.step === "picking" && (
        <SnapshotPicker mode="highlight" mapArea={() => mapArea.current} review={() => reviewBody.current}
          cancel={stopHighlighting} problem={highlightStep.problem} take={takeHighlight} />
      )}
      {highlightStep.step === "asking" && (
        <HighlightComposer key={JSON.stringify(highlightStep.picked)} name={highlightStep.picked.name}
          pick={highlightStep.pick}
          anchor={highlightStep.panel ? undefined : () => mapArea.current?.querySelector<SVGRectElement>(".ask-highlight-box") ?? null}
          prefer={highlightStep.prefer} outlined={highlightStep.panel}
          bounds={() => onScreen(reviewBody.current)}
          stopAt={() => mapArea.current?.getBoundingClientRect().right ?? window.innerWidth}
          suggestions={suggestionsFor(economy || aboutEconomy(highlightStep.picked), questions.questions,
            highlightedSite(detail.game.map, highlightStep.picked))}
          canAsk={questions.canAsk && !questions.asking} ask={askAboutHighlight} cancel={cancelHighlight} />
      )}
      {snapshot.step === "note" && (
        <SnapshotNote ref={noteField} key={snapshot.taken.title} title={snapshot.taken.title} pick={snapshot.pick} prefer={snapshot.prefer}
          bounds={() => onScreen(reviewBody.current)}
          clock={<SnapshotClock view={snapshot.taken.view} rounds={detail.rounds} />}
          picture={<SnapshotPicture view={snapshot.taken.view} game={pictureGame} />}
          canSave={evaluation.load.state === "ready"} locked={evaluation.evaluation.status === "Done"}
          saving={snapshot.saving} failure={snapshot.failure}
          problem={evaluation.load.state === "failed" ? { message: evaluation.load.message, retry: evaluation.retryLoad } : null}
          save={saveSnapshot} cancel={() => stopSnapshot(snapshot.from)}
          write={coachTeam && !isHosted()
            ? (signal) => writeSnapshotNote(detail.game.id, { team_id: coachTeam.id, view: snapshot.taken.view }, signal)
            : undefined}
          kept={keptNote?.taken === snapshot.taken ? keptNote : undefined} onNote={(note, written) => {
            const before = keptSnapshotNote(copy);
            keepSnapshotNote(copy, {
              taken: snapshot.taken, target: snapshot.target, at: snapshot.at, prefer: snapshot.prefer, note, written,
              saving: before?.taken === snapshot.taken ? before.saving : undefined,
            });
          }} />
      )}
      {savedCount > 0 && snapshot.step === "idle" && side !== "Evaluation" && (
        <SnapshotToast key={savedCount} beside={evaluationButton} open={() => { setSavedCount(0); openEvaluation(); }}
          done={toastDone} />
      )}
      </div>
    </div>
    </LiveContext>
  );
}

function ReviewWithDrawings({ detail, team }: ReviewProps) {
  // The playback clock updates the child without re-running the drawing editor or the other tabs' filters. Someone who
  // can only view a shared game draws nothing and saves nothing.
  const { canEdit } = useRoom();
  const editor = useDrawingEditor(detail.game.id, Boolean(getMapByName(detail.game.map)), canEdit);
  const questions = useQuestions(detail.game.id);
  const [tab, setTab] = useState<ReviewTab>("Replay");
  // Stats are kept here, so a trip to the Replay and back finds the Stats tab as it was left.
  const stats = useStatsState(detail.game.id, tab === "Stats");
  // The opponent first, the team a coach scouts: the Utility tab opens on the side that team played first.
  const utilityTeam = detail.game.teams.find((item) => item.id !== team.blueTeamId) ?? detail.game.teams[0];
  const utility = useUtilityState(detail.game.id, tab === "Utility", detail.rounds, utilityTeam?.id);
  // The same for the Heatmap: its filters and the pictures already counted stay for the visit. With no map recorded
  // there is nothing to draw heat on, so none is asked for.
  const heat = useHeatmapState(detail.game.id, detail.rounds, team.blueTeamId, tab === "Heatmap" && Boolean(detail.game.map));
  const [appearance, setAppearance] = useStoredAppearance();
  return (
    <AppearanceContext value={appearance}>
      <ReviewFrame detail={detail} team={team} editor={editor} tab={tab} setTab={setTab} setAppearance={setAppearance}
        stats={stats} utility={utility} heat={heat} questions={questions} />
    </AppearanceContext>
  );
}

function GameReviewPage() {
  const { gameId = "" } = useParams();
  const { back } = (useLocation().state ?? {}) as Visit;
  usePageTop();
  const load = useCallback((signal: AbortSignal) => getGame(gameId, signal), [gameId]);
  const { loading, error, data, retry } = useRetryableApi(load);
  const team = useCoachTeam(data?.game.teams ?? []);
  // What stopped the game may have stopped the coach's team too, so both are asked for again.
  function retryAll() {
    retry();
    if (team.error) team.retry();
  }
  return (
    <>
      <PageTitle>{data ? pageName(data) : "Game review"}</PageTitle>
      {!error && (loading || team.loading) && <LoadingPlaceholder label="Loading game..." variant="review" />}
      {error && (error instanceof ApiError && error.status === 404
        ? <p role="alert" className="form-notice form-error">{error.message}</p>
        // Someone invited opens only the games shared with them. Asking again can't help: the way out is their Library.
        : error instanceof ApiError && error.status === 403
          ? (
            <div className="game-list-failed">
              <p className="form-notice form-error" role="alert">{error.message}</p>
              <Link to="/library" className="my-team-button button-quiet">Go to Library</Link>
            </div>
          )
          : <GameListError message={error.message} onRetry={retryAll} />)}
      {error && back && <BackLink back={back} />}
      {data && !team.loading && <InRoom>{(copy) => <ReviewWithDrawings key={`${gameId}:${copy}`} detail={data} team={team} />}</InRoom>}
    </>
  );
}

export function GameReview() {
  const { gameId } = useParams();
  return <ViewBoundary key={gameId}><GameReviewPage /></ViewBoundary>;
}
