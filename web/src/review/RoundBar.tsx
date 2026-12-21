import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import type { components } from "../api/schema";
import type { ApiResult } from "../api/useApi";
import { spikeChange } from "../map/frame";
import { playerName } from "../map/playerDisplay";
import { SpikeIcon } from "../map/SpikeIcon";
import { clockLabel, secondsFrom } from "./roundClock";
import { roundResult } from "./roundResult";
import type { ReviewTab } from "./ReviewTabs";
import { RoundChoices, type RoundPicks } from "./RoundChoices";
import { TeamName } from "./TeamName";
import type { TeamColours } from "./useCoachTeam";
import type { useRoundPlayback } from "./useRoundPlayback";

type Economy = components["schemas"]["Economy"];
type GameDetail = components["schemas"]["GameDetail"];
type RoundPlayback = ReturnType<typeof useRoundPlayback>;
type Mark = { kind: "barriers" | "kill" | "planted" | "defused" | "end"; percent: number; label: string; team?: string };
type Round = components["schemas"]["Round"];

const TeamLegend = memo(function TeamLegend({ teams, colours }: { teams: GameDetail["game"]["teams"]; colours: TeamColours }) {
  return (
    <ul className="review-legend" aria-label="Team colours">
      {teams.map(team => <li key={team.id}><TeamName team={team} colours={colours} /></li>)}
    </ul>
  );
});

function playbackMarks(timeline: RoundPlayback["request"]["data"], frameAt: RoundPlayback["frameAt"], start: number,
  duration: number | null, result: ReturnType<typeof roundResult> | undefined, colours: TeamColours, showResult: boolean,
  clock: Round["clock"]) {
  if (duration === null || !Number.isFinite(start) || !result) return [];
  // A mark names players as the list beside the map does at that moment. Someone whose team isn't known isn't in that
  // list, so their name comes from the game's roster.
  function playerAt(at: string, id: string) {
    return frameAt?.(at).players.find(player => player.player_id === id)
      ?? timeline?.roster?.find(player => player.player_id === id);
  }
  const marks: Mark[] = [];
  // When the barriers dropped and play began, as the service read it. A round whose drop wasn't recorded has no mark;
  // its clock says why the time left is unknown.
  const drop = clock?.barriers_drop;
  if (typeof drop === "number" && drop >= 0 && drop <= duration) {
    marks.push({ kind: "barriers", percent: duration > 0 ? drop / duration * 100 : 0, label: `${clockLabel(drop)} Barriers drop` });
  }
  let hasDefuse = false;
  for (const event of timeline?.events ?? []) {
    const spikeKind = event.kind === "spike" ? spikeChange(event)?.kind : undefined;
    if (spikeKind === "defused") hasDefuse = true;
    const seconds = secondsFrom(start, event.at);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > duration) continue;
    const time = event.time_recorded === false ? "Time not recorded:" : clockLabel(seconds);
    const percent = duration > 0 ? seconds / duration * 100 : 0;
    if (event.kind === "kill") {
      const killer = playerAt(event.at, event.killer_id);
      const victim = playerAt(event.at, event.victim_id);
      marks.push({ kind: "kill", percent, team: killer?.team_id ? colours.get(killer.team_id) : undefined,
        label: `${time} ${playerName(killer?.name)} killed ${playerName(victim?.name)}` });
    } else if (spikeKind === "planted" || (spikeKind === "defused" && showResult)) {
      marks.push({ kind: spikeKind, percent, label: `${time} Spike ${spikeKind}` });
    }
  }
  const endKind = showResult && result.spikeEnding === "defused" && !hasDefuse ? "defused" : "end";
  const endLabel = showResult ? `Round over, ${result.how}` : "Round over";
  marks.push({ kind: endKind, percent: 100, label: `${clockLabel(duration)} ${endLabel}` });
  return marks;
}

const ScrubberMarks = memo(function ScrubberMarks({ marks }: { marks: Mark[] }) {
  // Paint the narrow kill ticks over wider marks at the same spot. Hover labels keep feed order.
  const paintOrder = [...marks.filter(mark => mark.kind !== "kill"), ...marks.filter(mark => mark.kind === "kill")];
  return paintOrder.map(({ kind, percent, label, team }, index) => (
    <span key={index} className="review-mark" data-kind={kind} data-team={team} style={{ left: `${percent}%` }} title={label}
      data-edge={kind === "barriers" ? (percent < 8 ? "start" : percent > 92 ? "end" : undefined) : undefined}>
      {/* The barrier drop is named on the bar, as it is where the round's play begins. */}
      {kind === "barriers" && <span className="review-mark-name">Barriers drop</span>}
      {kind === "planted" && <SpikeIcon planted />}
      {kind === "defused" && <svg viewBox="0 0 16 16" fill="none">
        <path d="m4 8 3 3 5-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>}
    </span>
  ));
});

/** The marks' labels for screen readers, which can't read them on the slider. */
const MarkList = memo(function MarkList({ marks }: { marks: Mark[] }) {
  return (
    <ul className="sr-only" aria-label="Events in this round">
      {marks.map(({ label }, index) => <li key={index}>{label}</li>)}
    </ul>
  );
});

function RoundScrubber({ playback, duration, marks, tab, picking, describedBy }: {
  playback: RoundPlayback; duration: number; marks: Mark[]; tab: ReviewTab; picking: boolean; describedBy?: string;
}) {
  const { seconds, seek, setScrubbing, scrubbing } = playback;
  const slider = useRef<HTMLInputElement>(null);
  const [hovered, setHovered] = useState<[Mark, ...Mark[]]>();
  const replay = tab === "Replay" && duration > 0;

  useLayoutEffect(() => {
    const input = slider.current;
    return () => {
      if (input && document.activeElement === input) document.getElementById("review-panel")?.focus();
    };
  }, []);
  const label = `${clockLabel(seconds)} of ${clockLabel(duration)}`;
  const progress = duration > 0 ? seconds / duration * 100 : 0;

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const step = event.shiftKey ? 5 : 1;
    let next: number;
    switch (event.key) {
      case "ArrowRight": case "ArrowUp": next = seconds + step; break;
      case "ArrowLeft": case "ArrowDown": next = seconds - step; break;
      case "PageUp": next = seconds + 10; break;
      case "PageDown": next = seconds - 10; break;
      case "Home": next = 0; break;
      case "End": next = duration; break;
      default: return;
    }
    event.preventDefault();
    seek(next);
  }

  // The marks are pointer-transparent so a drag can start or continue through any of them.
  function showMark(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch" || event.buttons) return;
    const track = event.currentTarget.firstElementChild;
    const box = track?.getBoundingClientRect();
    if (!box?.width) return;
    const x = event.clientX - box.left;
    let nearest: Mark | undefined;
    let distance = 9;
    for (const mark of marks) {
      const gap = Math.abs(x - mark.percent * box.width / 100);
      if (gap < distance) { nearest = mark; distance = gap; }
    }
    if (!nearest) {
      setHovered(undefined);
      return;
    }
    const percent = nearest.percent;
    const nearby = marks.filter(mark => mark !== nearest && Math.abs(mark.percent - percent) * box.width / 100 <= 2);
    setHovered([nearest, ...nearby]);
  }

  return (
    <div className="review-scrubber" onPointerMove={showMark} onPointerLeave={() => setHovered(undefined)}>
      <div className="review-scrubber-track" aria-hidden="true">
        <div className="review-scrubber-fill" style={{ transform: `scaleX(${progress / 100})` }} />
        <ScrubberMarks marks={marks} />
      </div>
      <input ref={slider} id="review-time" type="range" aria-label="Time in round" aria-valuetext={label} aria-describedby={describedBy}
        min={0} max={duration} step="any" value={seconds} disabled={picking || tab !== "Replay" || duration === 0}
        onChange={event => seek(event.currentTarget.valueAsNumber)} onKeyDown={onKeyDown}
        onPointerDown={event => {
          if (event.button !== 0) return;
          setHovered(undefined);
          if (replay) setScrubbing(true);
        }} />
      {!scrubbing && hovered && hovered.every(mark => marks.includes(mark)) && <span className="review-mark-tip" aria-hidden="true"
        style={{ "--mark-position": `${hovered[0].percent}%` } as CSSProperties}>
        {[...hovered].sort((a, b) => a.percent - b.percent).map((mark, index) =>
          <span className="block" key={index}>{mark.label}</span>)}
      </span>}
      {marks.length > 0 && <MarkList marks={marks} />}
    </div>
  );
}

/** Play and pause are drawn as in the prototype. */
function PlaybackGlyph({ kind }: { kind: "play" | "pause" }) {
  const glyphs = {
    play: { box: "0 0 20 22", path: "M3 2l15 9-15 9z" },
    pause: { box: "0 0 14 16", path: "M2 1h3.5v14H2zM8.5 1H12v14H8.5z" },
  };
  const { box, path } = glyphs[kind];
  return <svg viewBox={box} aria-hidden="true" fill="currentColor" data-glyph={kind}><path d={path} /></svg>;
}

export function RoundBar({ detail, colours, playback, selectRoundNumber, tab, showResult = true, pick, economy }: {
  detail: GameDetail; colours: TeamColours; playback: RoundPlayback; selectRoundNumber: (number: number) => void;
  tab: ReviewTab; showResult?: boolean;
  /** Each team's buy in every round, for the round chips' glow and hover card (D-057). */
  economy: ApiResult<Economy>;
  /** The Heatmap's Pick rounds: the round cells pick rounds for the heat, and the clock is set aside. */
  pick?: RoundPicks & { pickable: number[]; setPicks: (rounds: number[]) => void };
}) {
  const active = tab === "Replay";
  const { game, rounds } = detail;
  const { round, start, duration, seconds, playing, speed, request, frameAt } = playback;
  const timeline = request.data;
  const result = useMemo(() => round && roundResult(round, game.teams), [round, game.teams]);
  const marks = useMemo(() => playbackMarks(timeline, frameAt, start, duration, result, colours, showResult, round?.clock),
    [timeline, frameAt, start, duration, result, colours, showResult, round?.clock]);
  const playLabel = playing ? "Pause" : "Play";
  const drop = round?.clock?.barriers_drop;
  // A round that failed to load, or came without its events, must not look like one where nothing happened.
  const eventsUnavailable = request.error !== null || timeline?.events === null;
  const strip = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (active && focused?.matches(":disabled") && strip.current?.contains(focused)) {
      document.getElementById("review-panel")?.focus();
    }
  }, [active, duration, request.error, rounds]);

  return (
    // Off the Replay the clock changes nothing, so it is dimmed and still, as in the prototype.
    <section ref={strip} className="review-round-bar" aria-label={pick ? "Pick rounds for the heat map" : "Round selection"}
      data-picking={pick ? true : undefined} data-idle={active ? undefined : true}>
      <TeamLegend teams={game.teams} colours={colours} />
      <RoundChoices detail={detail} colours={colours} selected={round?.number} selectRound={selectRoundNumber} showScore={showResult && !pick} pick={pick}
        economy={economy} />
      {pick && (
        <div className="heat-picks" role="group" aria-label="Round actions">
          <span aria-live="polite"><b>{pick.picked.length}</b> of {pick.pickable.length} picked</span>
          <button type="button" disabled={pick.picked.length === pick.pickable.length}
            onClick={() => pick.setPicks(pick.pickable)}>All</button>
          <button type="button" disabled={!pick.picked.length} onClick={() => pick.setPicks([])}>Clear</button>
        </div>
      )}
      {!!detail.rounds?.length && detail.missing.rounds && (
        <p className="review-round-problem">Problem with the saved copy: {detail.missing.rounds}</p>
      )}
      {round && <>
        <div className="review-clock-lead">
          <button type="button" className="review-play-toggle" aria-label={playLabel} title={playLabel}
            aria-keyshortcuts="Space" disabled={!active || !duration || request.error !== null} onClick={playback.toggle}>
            <PlaybackGlyph kind={playing ? "pause" : "play"} />
          </button>
          <button type="button" className="review-speed" aria-label={`Playback speed, ${speed}x`} title="Playback speed"
            disabled={!active} onClick={playback.cycleSpeed}>{speed}x</button>
          <span className="review-playback-time">
            {/* As in the prototype, the round's number is set smaller than the word, on the same line as the clock. */}
            <b>Round <span>{round.number}</span></b>
            {duration !== null && <span><output htmlFor="review-time">{clockLabel(seconds)}</output> / {clockLabel(duration)}</span>}
          </span>
        </div>
        <div className="review-clock">
          {duration !== null
            ? <RoundScrubber playback={playback} duration={duration} marks={marks} tab={tab} picking={Boolean(pick)}
                describedBy={eventsUnavailable ? "review-events-unavailable" : undefined} />
            : <>
                <span title={round.missing.started_at ?? round.missing.ended_at}>Round time unavailable</span>
                {typeof drop === "number" && drop >= 0 && (
                  <ul aria-label="Events in this round"><li>{clockLabel(drop)} Barriers drop</li></ul>
                )}
              </>}
          {eventsUnavailable && <p id="review-events-unavailable" className="review-events-unavailable"
            title={request.error?.message ?? timeline?.missing.events}>
            Kills and spike events unavailable
          </p>}
        </div>
        {result && showResult && <p className="review-round-result" title={result.title} data-team={result.winner && colours.get(result.winner.id)}>
          {result.winnerLabel}<span>, {result.how}</span>
        </p>}
      </>}
    </section>
  );
}
