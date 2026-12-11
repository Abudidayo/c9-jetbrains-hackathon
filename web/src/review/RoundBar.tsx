import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent } from "react";
import type { components } from "../api/schema";
import { spikeChange } from "../map/frame";
import { playerName } from "../map/playerDisplay";
import { SpikeIcon } from "../map/SpikeIcon";
import { secondsFrom, timeLabel } from "./roundClock";
import { roundResult } from "./roundResult";
import { TeamName } from "./TeamName";
import type { TeamColours } from "./useCoachTeam";
import type { useRoundPlayback } from "./useRoundPlayback";

type GameDetail = components["schemas"]["GameDetail"];
type RoundPlayback = ReturnType<typeof useRoundPlayback>;
type Mark = { kind: "kill" | "planted" | "defused" | "end"; percent: number; label: string; team?: string };

const RoundChoices = memo(function RoundChoices({ detail, colours, selected, selectRound, showResult }: {
  detail: GameDetail; colours: TeamColours; selected: number; selectRound: RoundPlayback["selectRound"];
  showResult: boolean;
}) {
  const { game, rounds } = detail;
  return (
    <div className="review-round-row">
      <ul className="review-legend" aria-label="Team colours">
        {game.teams.map(team => <li key={team.id}><TeamName team={team} colours={colours} /></li>)}
      </ul>
      {rounds?.length ? (
        <fieldset className="review-rounds">
          <legend className="sr-only">Choose a round</legend>
          {rounds.map((round, index) => {
            const { winner, label } = roundResult(round, game.teams);
            const choiceLabel = `Round ${round.number}, ${winner?.name?.trim() || "winner unknown"}`;
            const afterHalf = index > 0 && round.number > 12 && rounds[index - 1].number <= 12;
            return (
              <label key={round.number} className="review-round" title={showResult ? `Round ${round.number}, ${label}` : choiceLabel}
                data-after-half={afterHalf || undefined} data-team={winner && colours.get(winner.id)}>
                <input type="radio" name="review-round" aria-label={choiceLabel}
                  checked={selected === index} onChange={() => selectRound(index)} />
                <span>{round.number}</span>
              </label>
            );
          })}
        </fieldset>
      ) : <p>{detail.missing.rounds ?? "No rounds recorded."}</p>}
    </div>
  );
});

function playbackMarks(timeline: RoundPlayback["request"]["data"], start: number, duration: number | null,
  result: ReturnType<typeof roundResult> | undefined, colours: TeamColours, showResult: boolean) {
  if (duration === null || !Number.isFinite(start) || !result) return [];
  const players = new Map<string, { name: string | null; team: string }>();
  for (const sample of timeline?.players ?? []) {
    const known = players.get(sample.player_id);
    if (!known?.name?.trim()) players.set(sample.player_id, { name: sample.name, team: sample.team_id });
  }
  const marks: Mark[] = [];
  let hasDefuse = false;
  for (const event of timeline?.events ?? []) {
    const spikeKind = event.kind === "spike" ? spikeChange(event)?.kind : undefined;
    if (spikeKind === "defused") hasDefuse = true;
    const seconds = secondsFrom(start, event.at);
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > duration) continue;
    const time = timeLabel(seconds);
    const percent = duration > 0 ? seconds / duration * 100 : 0;
    if (event.kind === "kill") {
      const killer = players.get(event.killer_id);
      const victim = players.get(event.victim_id);
      marks.push({ kind: "kill", percent, team: killer && colours.get(killer.team),
        label: `${time} ${playerName(killer?.name)} killed ${playerName(victim?.name)}` });
    } else if (spikeKind === "planted" || spikeKind === "defused") {
      marks.push({ kind: spikeKind, percent, label: `${time} Spike ${spikeKind}` });
    }
  }
  const endKind = showResult && result.spikeEnding === "defused" && !hasDefuse ? "defused" : "end";
  const endLabel = showResult ? `Round over, ${result.how}` : "Round over";
  marks.push({ kind: endKind, percent: 100, label: `${timeLabel(duration)} ${endLabel}` });
  return marks;
}

const ScrubberMarks = memo(function ScrubberMarks({ marks }: { marks: Mark[] }) {
  return marks.map(({ kind, percent, label, team }, index) => (
    <span key={index} className="review-mark" data-kind={kind} data-team={team} style={{ left: `${percent}%` }} title={label}>
      {kind === "planted" && <SpikeIcon />}
      {kind === "defused" && <svg viewBox="0 0 16 16" fill="none">
        <path d="m4 8 3 3 5-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>}
    </span>
  ));
});

function RoundScrubber({ playback, duration, marks, disabled, describedBy }: {
  playback: RoundPlayback; duration: number; marks: Mark[]; disabled: boolean; describedBy?: string;
}) {
  const { seconds, seek, setScrubbing, scrubbing } = playback;
  const slider = useRef<HTMLInputElement>(null);
  const [hovered, setHovered] = useState<[Mark, ...Mark[]]>();
  if (disabled && hovered) setHovered(undefined);

  useLayoutEffect(() => {
    const input = slider.current;
    return () => {
      if (input && document.activeElement === input) document.getElementById("review-panel")?.focus();
    };
  }, []);
  const label = `${timeLabel(seconds)} of ${timeLabel(duration)}`;
  const progress = duration > 0 ? seconds / duration * 100 : 0;

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const step = event.shiftKey ? 5 : 1;
    let next: number;
    switch (event.key) {
      case " ": case "Spacebar":
        event.preventDefault();
        if (!event.repeat) playback.toggle();
        return;
      case "[": case "]":
        event.preventDefault();
        playback.selectRound(playback.index + (event.key === "]" ? 1 : -1));
        return;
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
    if (disabled || event.pointerType === "touch" || event.buttons) return;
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
        min={0} max={duration} step="any" value={seconds} disabled={disabled}
        onChange={event => seek(event.currentTarget.valueAsNumber)} onKeyDown={onKeyDown}
        onPointerDown={event => { if (event.button === 0) { setHovered(undefined); setScrubbing(true); } }} />
      {!disabled && !scrubbing && hovered && hovered.every(mark => marks.includes(mark)) && <span className="review-mark-tip" aria-hidden="true"
        style={{ "--mark-position": `${hovered[0].percent}%` } as CSSProperties}>
        {[...hovered].sort((a, b) => a.percent - b.percent).map((mark, index) =>
          <span className="block" key={index}>{mark.label}</span>)}
      </span>}
    </div>
  );
}

function PlaybackGlyph({ kind }: { kind: "play" | "pause" | "previous" | "next" }) {
  const paths = { play: "M4 2l12 7-12 7z", pause: "M4 2h3v14H4zm7 0h3v14h-3z",
    previous: "M3 3h2v12H3zm12 0-8 6 8 6z", next: "M15 3h-2v12h2zM3 3l8 6-8 6z" };
  return <svg viewBox="0 0 18 18" aria-hidden="true" fill="currentColor"><path d={paths[kind]} /></svg>;
}

export function RoundBar({ detail, colours, playback, active, showResult = true }: {
  detail: GameDetail; colours: TeamColours; playback: RoundPlayback; active: boolean; showResult?: boolean;
}) {
  const { game, rounds } = detail;
  const { index, round, start, duration, seconds, playing, speed, selectRound, request } = playback;
  const timeline = request.data;
  const result = useMemo(() => round && roundResult(round, game.teams), [round, game.teams]);
  const marks = useMemo(() => playbackMarks(timeline, start, duration, result, colours, showResult),
    [timeline, start, duration, result, colours, showResult]);
  const playLabel = playing ? "Pause" : "Play";
  const eventsUnavailable = timeline?.events === null;
  const strip = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (active && focused?.matches(":disabled") && strip.current?.contains(focused)) {
      document.getElementById("review-panel")?.focus();
    }
  }, [active, duration, index, request.error, rounds]);

  return (
    <section ref={strip} className="review-round-bar" aria-label="Round selection">
      <RoundChoices detail={detail} colours={colours} selected={index} selectRound={selectRound} showResult={showResult} />
      {round && <div className="review-clock">
        <div className="review-playback-lead">
          <div className="review-playback-buttons">
            <button type="button" aria-label="Previous round" title="Previous round" disabled={!active || index === 0}
              onClick={() => selectRound(index - 1)}><PlaybackGlyph kind="previous" /></button>
            <button type="button" className="review-play-toggle" aria-label={playLabel} title={playLabel}
              aria-keyshortcuts="Space" disabled={!active || !duration || request.error !== null} onClick={playback.toggle}>
              <PlaybackGlyph kind={playing ? "pause" : "play"} />
            </button>
            <button type="button" aria-label="Next round" title="Next round" disabled={!active || index === (rounds?.length ?? 1) - 1}
              onClick={() => selectRound(index + 1)}><PlaybackGlyph kind="next" /></button>
          </div>
          <button type="button" className="review-speed" aria-label={`Playback speed, ${speed}x`} title="Playback speed"
            disabled={!active} onClick={playback.cycleSpeed}>{speed}x</button>
          <span className="review-playback-time">
            <b>Round {round.number}</b>
            {duration !== null && <span>{timeLabel(seconds)} / {timeLabel(duration)}</span>}
          </span>
        </div>
        <div className="review-clock-scrubber">
          {duration !== null
            ? <RoundScrubber playback={playback} duration={duration} marks={marks} disabled={!active || duration === 0}
                describedBy={eventsUnavailable ? "review-events-unavailable" : undefined} />
            : <span title={round.missing.started_at ?? round.missing.ended_at}>Round time unavailable</span>}
          {eventsUnavailable && <p id="review-events-unavailable" className="review-events-unavailable" title={timeline.missing.events}>
            Kills and spike events unavailable
          </p>}
        </div>
        {result && showResult && <p className="review-round-result" title={result.title} data-team={result.winner && colours.get(result.winner.id)}>
          {result.label}
        </p>}
      </div>}
    </section>
  );
}
