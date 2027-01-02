import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import type { components } from "../api/schema";
import type { ApiResult } from "../api/useApi";
import { Popover } from "./Popover";
import { clockLabel } from "./roundClock";
import { roundTotal } from "./roundHalves";
import { markText, roundMarks, spreadOut, type RoundMark } from "./roundMarks";
import { RoundChoices, type RoundPicks } from "./RoundChoices";
import type { PlayerSettings } from "./playerSettings";
import { TeamLogo } from "../teams/TeamLogo";
import { TimelinePeople } from "../live/TimelinePeople";
import type { TeamColours } from "./useCoachTeam";
import type { useRoundPlayback } from "./useRoundPlayback";
import "./player.css";

type Economy = components["schemas"]["Economy"];
type GameDetail = components["schemas"]["GameDetail"];
type RoundPlayback = ReturnType<typeof useRoundPlayback>;

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const glyphs = {
  play: <path d="M5 2.6v10.8L13.4 8z" fill="currentColor" />,
  pause: <path d="M4 2.8h2.8v10.4H4zM9.2 2.8H12v10.4H9.2z" fill="currentColor" />,
  back: <>
    <path d="M3.2 8.9A5 5 0 1 0 4.6 4.4" {...stroke} /><path d="M4.6 1.6v2.9h2.9" {...stroke} />
    <text x="8.6" y="10.9" textAnchor="middle" fontSize="6.6" fontWeight="700" fill="currentColor">5</text>
  </>,
  fast: <path d="M1.6 3.4v9.2L7.8 8zM8.2 3.4v9.2L14.4 8z" fill="currentColor" />,
  previous: <><path d="M3.5 3v10" {...stroke} /><path d="M12.5 3.2v9.6L5.6 8z" fill="currentColor" /></>,
  next: <><path d="M12.5 3v10" {...stroke} /><path d="M3.5 3.2v9.6L10.4 8z" fill="currentColor" /></>,
  down: <path d="M4.5 6.5 8 10l3.5-3.5" {...stroke} />,
  gear: <><path d={gearPath()} {...stroke} /><circle cx="8" cy="8" r="2" {...stroke} /></>,
  skull: <path fill="currentColor" fillRule="evenodd" d="M8 1.6c-3.4 0-6 2.5-6 5.8 0 2 .9 3.4 2.4 4.2v1.8c0 .5.4.9.9.9h5.4c.5 0 .9-.4.9-.9v-1.8c1.5-.8 2.4-2.2 2.4-4.2 0-3.3-2.6-5.8-6-5.8zM4.4 7.7a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0zM8.6 7.7a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0zM7.2 10.6 8 9.4l.8 1.2z" />,
  check: <path d="m4 8.4 2.6 2.6L12 5.4" {...stroke} strokeWidth={1.8} />,
  note: <><path d="M2.5 13.5h11" {...stroke} /><path d="M4.4 11.2 10.9 4.7l1.6 1.6L6 12.8H4.4z" {...stroke} /></>,
};

function gearPath() {
  const points = Array.from({ length: 16 }, (_, index) => {
    const angle = (index / 16) * Math.PI * 2 - Math.PI / 16;
    const radius = index % 2 ? 5.1 : 6.6;
    return `${(8 + radius * Math.cos(angle)).toFixed(2)} ${(8 + radius * Math.sin(angle)).toFixed(2)}`;
  });
  return `M${points.join("L")}Z`;
}

function Glyph({ name, size = 16 }: { name: keyof typeof glyphs; size?: number }) {
  return <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false">{glyphs[name]}</svg>;
}

/** The spike as the timeline draws it: a bone diamond with a line down its middle. */
function SpikeMark() {
  return (
    <svg viewBox="0 0 12 20" width="11" height="18" aria-hidden="true" focusable="false">
      <path d="M6 .8 10.6 5v10L6 19.2 1.4 15V5z" fill="currentColor" />
      <path d="M6 5.4v9.2" className="round-player-spike-line" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/** What happened, in words with each player's name in their team's colour. */
function MarkWords({ mark }: { mark: RoundMark }) {
  return mark.words.map(({ text, team }, index) => team || index === 0 && mark.kind === "barriers"
    ? <b key={index} data-team={team}>{text}</b> : <span key={index}>{text}</span>);
}

type Tip = { x: number; top: number; content: ReactNode; marks?: RoundMark[]; markIndex?: number; touch?: { round: number; playing: boolean } };

/** A small box above what it explains, kept inside the player. */
function PlayerTip({ tip, frame }: { tip: Tip; frame: RefObject<HTMLElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState<number>();
  useLayoutEffect(() => {
    // zero-ok: a pixel width, before the box is drawn
    const width = box.current?.offsetWidth ?? 0;
    const room = frame.current?.clientWidth ?? width;
    setLeft(Math.max(8, Math.min(room - width - 8, tip.x - width / 2)));
  }, [tip, frame]);
  return (
    <div ref={box} className="round-player-tip popup-surface" aria-hidden="true"
      style={{ left, top: tip.top, visibility: left === undefined ? "hidden" : undefined }}>
      {tip.content}
    </div>
  );
}

/**
 * How wide each mark's button is. Kills have their own row above the line; everything else sits on the line and is
 * moved apart there.
 */
const MARK_WIDTH: Record<RoundMark["kind"], number> = { kill: 16, cast: 8, plant: 15, defused: 16, barriers: 12 };
/** How far down the timeline its line is, in pixels: `--line` in player.css. */
const LINE = 26;
/** How near the pointer must be to an ability's dot, in pixels, to read it. */
const CAST_REACH = 5;
const fractionOf = (at: number, duration: number) => duration > 0 ? Math.max(0, Math.min(1, at / duration)) : 0;

/**
 * Row one: the round's time as a thin line filled up to its handle, with what happened on it. Each mark is a button:
 * hover or focus says what happened and when, and a click goes to two seconds before it. The abilities' dots cover much
 * of the line in a busy round, so the mouse goes through them: a click or a drag lands on the line, and pointing at a
 * dot still says what it is. Marks that would touch are moved apart, each crowd centred on where it happened. The time slider under them is the browser's own, so the
 * keyboard and screen readers work as everywhere.
 */
const Timeline = memo(function Timeline({ playback, duration, marks, enabled, describedBy, showTip, roundButton }: {
  playback: RoundPlayback; duration: number; marks: RoundMark[]; enabled: boolean; describedBy?: string;
  showTip: React.Dispatch<React.SetStateAction<Tip | null>>; roundButton: RefObject<HTMLButtonElement | null>;
}) {
  const { index, seconds, seek, setScrubbing, playing } = playback;
  const bar = useRef<HTMLDivElement>(null);
  const pressedBy = useRef<string | null>(null);
  // The old round's marks can leave. Give back focus before the browser drops it.
  const markGroup = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    return () => {
      if (element.contains(document.activeElement)) roundButton.current?.focus({ preventScroll: true });
    };
  }, [roundButton]);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver !== "function") return;
    const watch = new ResizeObserver(() => setWidth(element.clientWidth));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  // A round without a time removes the slider. Its shortcuts still work from the review.
  useLayoutEffect(() => {
    const slider = bar.current?.querySelector("input");
    return () => {
      if (slider === document.activeElement) document.getElementById("review-panel")?.focus();
    };
  }, []);
  const [focused, setFocused] = useState(0);
  const placed = useMemo(() => {
    const at = new Map<RoundMark, { x: number; width: number; hitWidth?: number }>();
    for (const row of [marks.filter(mark => mark.kind === "kill"), marks.filter(mark => mark.kind !== "kill")]) {
      const spread = spreadOut(row.map(mark => fractionOf(mark.seconds, duration) * width),
        row.map(mark => MARK_WIDTH[mark.kind]), width);
      row.forEach((mark, index) => {
        const position = spread[index];
        if (mark.kind !== "kill") return at.set(mark, position);
        const previous = spread[index - 1];
        const next = spread[index + 1];
        const hitWidth = Math.min(24, previous ? position.x - previous.x : Infinity, next ? next.x - position.x : Infinity);
        at.set(mark, { ...position, hitWidth });
      });
    }
    return marks.map(mark => ({ mark, ...at.get(mark)! }));
  }, [marks, width, duration]);
  // The words under the line: never hidden, moved down a row when they would touch.
  const named = placed.filter(({ mark }) => mark.kind === "barriers" || mark.kind === "plant");
  const low = named.length === 2 && Math.abs(named[0].x - named[1].x) < 110;
  const progress = fractionOf(seconds, duration) * 100;

  function markKeys(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const next = Math.max(0, Math.min(placed.length - 1, focused + step));
    setFocused(next);
    bar.current?.querySelectorAll<HTMLButtonElement>(".round-player-mark")[next]?.focus();
  }

  function pointAtTime(event: PointerEvent<HTMLDivElement>) {
    if (!enabled || (event.target as Element).closest(".round-player-mark")) return;
    // Someone's bubble on the line names them beside it instead.
    if ((event.target as Element).closest(".live-timeline-person")) return showTip(null);
    const box = bar.current?.getBoundingClientRect();
    if (!box?.width) return;
    const x = event.clientX - box.left;
    const near = Math.abs(event.clientY - box.top - LINE) > CAST_REACH + 2 ? -1 : placed.reduce((best, { mark, x: at }, index) =>
      mark.kind === "cast" && Math.abs(at - x) <= CAST_REACH && (best < 0 || Math.abs(at - x) < Math.abs(placed[best].x - x))
        ? index : best, -1);
    if (near >= 0) return markTip(near, event.pointerType === "touch");
    if (event.pointerType === "touch") return;
    // zero-ok: a pixel offset
    showTip({ marks, x: x + (bar.current?.offsetLeft ?? 0), top: 0,
      content: <span className="round-player-tip-clock">{clockLabel(Math.max(0, Math.min(1, x / box.width)) * duration)}</span> });
  }

  // When a narrower bar spreads crowded marks apart, the tip follows the same mark to its new centre.
  useLayoutEffect(() => {
    // zero-ok: a pixel offset
    const left = bar.current?.offsetLeft ?? 0;
    showTip(tip => tip?.marks === marks && tip.markIndex !== undefined
      ? { ...tip, x: placed[tip.markIndex].x + left } : tip);
  }, [marks, placed, showTip]);

  function markTip(at: number, touch = false) {
    const { mark, x } = placed[at];
    // zero-ok: a pixel offset
    const left = bar.current?.offsetLeft ?? 0;
    showTip({ marks, markIndex: at, touch: touch ? { round: index, playing } : undefined,
      x: x + left, top: mark.kind === "kill" ? -5 : 8, content: (
      <span className="round-player-tip-row">
        <span><MarkWords mark={mark} /></span>
        <span className="round-player-tip-time">{mark.timed ? clockLabel(mark.seconds) : "Time not recorded"}</span>
      </span>
    ) });
  }

  return (
    <div ref={bar} className="round-player-bar" data-low={low || undefined}
      onPointerMove={event => { if (event.pointerType !== "touch") pointAtTime(event); }}
      onPointerDown={event => { if (event.pointerType === "touch") pointAtTime(event); }}
      onPointerLeave={event => { if (event.pointerType !== "touch") showTip(null); }}>
      <div className="round-player-track" aria-hidden="true">
        <div className="round-player-fill" style={{ width: `${progress}%` }} />
      </div>
      <input id="review-time" type="range" aria-label="Time in round" aria-describedby={describedBy}
        aria-valuetext={`${clockLabel(seconds)} of ${clockLabel(duration)}`}
        min={0} max={duration} step="any" value={seconds} disabled={!enabled}
        onChange={event => seek(event.currentTarget.valueAsNumber)}
        onKeyDown={event => {
          // A second at a time, five with Shift, as the arrow keys do on the rest of the review.
          if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
          const step = event.shiftKey ? 5 : 1;
          const next = { ArrowRight: seconds + step, ArrowUp: seconds + step, ArrowLeft: seconds - step,
            ArrowDown: seconds - step, PageUp: seconds + 10, PageDown: seconds - 10, Home: 0, End: duration }[event.key];
          if (next === undefined) return;
          event.preventDefault();
          seek(next);
        }}
        onPointerDown={event => {
          if (event.button !== 0) return;
          showTip(null);
          setScrubbing(true);
        }} />
      <div className="round-player-handle" aria-hidden="true" style={{ left: `${progress}%` }} />
      {placed.length > 0 && (
        <div key={`${index}:${enabled}`} ref={markGroup} className="round-player-marks" role="group" aria-label="What happened" onKeyDown={markKeys}>
          {placed.map(({ mark, x, width: room, hitWidth }, index) => (
            <button key={index} type="button" className="round-player-mark" data-kind={mark.kind} data-team={mark.team}
              style={{ left: x, "--mark-width": `${room}px`, "--kill-hit-width": hitWidth === undefined ? undefined : `${hitWidth}px` } as CSSProperties}
              tabIndex={index === Math.min(focused, placed.length - 1) ? 0 : -1} disabled={!enabled}
              aria-label={`${markText(mark)}, ${mark.timed ? clockLabel(mark.seconds) : "time not recorded"}`}
              onPointerEnter={event => { if (event.pointerType !== "touch") markTip(index); }}
              onPointerLeave={event => { if (event.pointerType !== "touch") showTip(null); }}
              onFocus={() => { setFocused(index); markTip(index); }} onBlur={() => showTip(null)}
              onPointerDown={event => { pressedBy.current = event.pointerType; event.stopPropagation(); }}
              onClick={event => {
                if (event.detail && pressedBy.current === "touch") markTip(index, true);
                else showTip(null);
                seek(Math.max(0, mark.seconds - 2));
              }}>
              {mark.kind === "kill" ? <Glyph name="skull" size={14} />
                : mark.kind === "plant" ? <SpikeMark />
                  : mark.kind === "defused" ? <Glyph name="check" size={12} /> : <i />}
            </button>
          ))}
        </div>
      )}
      <TimelinePeople roundNumber={playback.round?.number} duration={duration} width={width} mine={width * progress / 100} shown={enabled} />
      {named.length > 0 && (
        <div className="round-player-words" aria-hidden="true">
          {named.map(({ mark, x }, index) => (
            <span key={mark.kind} className="round-player-word" data-low={low && index === 1 || undefined}
              style={{ left: Math.max(36, Math.min(width - 36, x)) }}>
              {mark.kind === "plant" ? "Spike planted" : "Barriers drop"}
            </span>
          ))}
        </div>
      )}
    </div>
  );
});

function ControlButton({ label, keys, shortcut, className, pressed, disabled, dialogOpen, buttonRef, onClick, children, showTip, frame }: {
  label: string; keys?: string; shortcut?: string; className?: string; pressed?: boolean; disabled?: boolean;
  dialogOpen?: boolean; buttonRef?: RefObject<HTMLButtonElement | null>;
  onClick: () => void; children: ReactNode; showTip: (tip: Tip | null) => void; frame: RefObject<HTMLElement | null>;
}) {
  function tip(element: HTMLElement) {
    if (dialogOpen) return;
    const box = element.getBoundingClientRect();
    const within = frame.current?.getBoundingClientRect();
    if (!within) return;
    showTip({ x: box.left + box.width / 2 - within.left, top: box.top - within.top - 6, content: (
      <span className="round-player-tip-row"><span>{label}</span>{shortcut && <kbd>{shortcut}</kbd>}</span>
    ) });
  }
  return (
    <button ref={buttonRef} type="button" className={`round-player-button${className ? ` ${className}` : ""}`} aria-label={label}
      aria-keyshortcuts={keys} aria-pressed={pressed} disabled={disabled}
      aria-haspopup={dialogOpen === undefined ? undefined : "dialog"} aria-expanded={dialogOpen}
      onPointerEnter={event => { if (event.pointerType !== "touch") tip(event.currentTarget); }}
      onPointerLeave={() => showTip(null)} onFocus={event => tip(event.currentTarget)} onBlur={() => showTip(null)}
      onClick={() => { showTip(null); onClick(); }}>
      {children}
    </button>
  );
}

/**
 * The round player under the map, as plain as a video player. Row one is the round's timeline. Row two holds the
 * rounds (previous, the round with a pop-up of every round, next), playing (back 5 seconds, play, fast forward), and
 * the time and the gear for the settings. Off the Replay the timeline, playing and the time change nothing, so they
 * are left out and keep their room. With the Heatmap's Pick rounds on, the rounds pop-up picks rounds for the heat.
 */
export function RoundPlayer({
  detail, colours, playback, settings, tab, showResult, pick, askedToPick, economy, selectRoundNumber, settingsMenu, noteBar,
}: {
  detail: GameDetail; colours: TeamColours; playback: RoundPlayback; settings: PlayerSettings;
  tab: string; showResult: boolean; economy: ApiResult<Economy>; selectRoundNumber: (number: number) => void;
  /** The Heatmap's Pick rounds: the rounds pop-up picks rounds for the heat. It opens each time `askedToPick` counts up. */
  pick?: RoundPicks & { pickable: number[]; setPicks: (rounds: number[]) => void };
  askedToPick: number;
  /** The settings pop-up's contents. */
  settingsMenu: ReactNode;
  /** Turns the note bar over the player on and off, on the Replay. Without it there is no note bar. */
  noteBar?: { on: boolean; toggle: () => void };
}) {
  const active = tab === "Replay";
  const { rounds } = detail;
  const { round, index, start, duration, seconds, playing, speed, request, frameAt } = playback;
  const timeline = request.data;
  const marks = useMemo(() => roundMarks({ timeline, frameAt, start, duration, clock: round?.clock, colours,
    settings, showResult }), [timeline, frameAt, start, duration, round?.clock, colours, settings, showResult]);
  const eventsUnavailable = timeline?.events === null;
  const frame = useRef<HTMLElement>(null);
  const roundButton = useRef<HTMLButtonElement>(null);
  const gear = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<"rounds" | "settings" | null>(null);
  // Pick rounds opens the rounds pop-up, and turning it off closes a pop-up that was picking.
  const [seen, setSeen] = useState({ asked: askedToPick, picking: Boolean(pick) });
  if (seen.asked !== askedToPick || seen.picking !== Boolean(pick)) {
    setSeen({ asked: askedToPick, picking: Boolean(pick) });
    if (pick && askedToPick !== seen.asked) setOpen("rounds");
    else if (seen.picking !== Boolean(pick) && open === "rounds") setOpen(null);
  }
  // Esc in a pop-up that Pick rounds opened goes back to Pick rounds.
  const askedFrom = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    askedFrom.current = askedToPick && document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [askedToPick]);
  const pickedBy = useRef<string | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  if (tip?.marks && (!active || tip.marks !== marks)) setTip(null);
  else if (tip?.touch && (tip.touch.round !== index || (playing && !tip.touch.playing))) setTip(null);
  const touchTip = Boolean(tip?.touch);
  useEffect(() => {
    if (!touchTip) return;
    const dismiss = () => setTip(null);
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [touchTip]);
  const count = rounds?.length;
  const total = roundTotal(detail);
  const canPlay = active && Boolean(duration) && request.error === null;

  // The focus never stays on a control that has just turned off.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (focused?.matches(":disabled") && frame.current?.contains(focused)) document.getElementById("review-panel")?.focus();
  }, [active, duration, request.error, index]);

  function closePop(refocus: boolean) {
    const from = open === "settings" ? gear.current : askedFrom.current?.isConnected ? askedFrom.current : roundButton.current;
    askedFrom.current = null;
    setOpen(null);
    if (refocus) from?.focus();
  }

  const button = (props: Omit<Parameters<typeof ControlButton>[0], "showTip" | "frame">) =>
    <ControlButton {...props} showTip={setTip} frame={frame} />;

  return (
    <section ref={frame} className="round-player" aria-label="Round player" data-idle={active ? undefined : true}>
      {round && duration !== null ? (
        <Timeline playback={playback} duration={duration} marks={marks} enabled={active} showTip={setTip} roundButton={roundButton}
          describedBy={eventsUnavailable ? "review-events-unavailable" : undefined} />
      ) : (
        <p className="round-player-missing">
          {!count ? <span title={detail.missing.rounds ?? undefined}>No rounds</span>
            : <span title={[round?.missing.started_at ?? round?.missing.ended_at, typeof round?.clock?.barriers_drop === "number"
                && `Barriers dropped at ${clockLabel(round.clock.barriers_drop)}`].filter(Boolean).join(". ") || undefined}>
              Round time missing
            </span>}
        </p>
      )}
      {(eventsUnavailable || (Boolean(count) && detail.missing.rounds)) && (
        <p className="round-player-note">
          {eventsUnavailable && <span id="review-events-unavailable" title={timeline?.missing.events}>
            Kills and spike missing
          </span>}
          {Boolean(count) && detail.missing.rounds && <span title={detail.missing.rounds}>Some rounds missing</span>}
        </p>
      )}
      {!active && round && request.error && <p className="round-player-note">
        <span className="form-error" title={request.error.message}>Round {round.number} didn't load.</span>
      </p>}
      <div className="round-player-controls">
        <div className="round-player-rounds">
          {!pick && button({ label: "Previous round", shortcut: "[", keys: "[", disabled: index <= 0 || !count,
            onClick: () => playback.selectRound(index - 1), children: <Glyph name="previous" /> })}
          <button ref={roundButton} type="button" className="round-player-round" aria-haspopup="dialog"
            aria-expanded={open === "rounds"} disabled={!count}
            aria-label={pick ? undefined : round ? `Round ${round.number}${total ? ` of ${total}` : ""}, pick a round` : "Pick a round"}
            onClick={() => { askedFrom.current = null; setOpen(open === "rounds" ? null : "rounds"); }}>
            {pick ? <span><b>{pick.picked.length}</b> {pick.picked.length === 1 ? "round" : "rounds"} picked</span>
              : round ? <span>Round <b>{round.number}</b>{total && <span className="round-player-of"> of {total}</span>}</span> : <span>Rounds</span>}
            <Glyph name="down" size={12} />
          </button>
          {!pick && button({ label: "Next round", shortcut: "]", keys: "]", disabled: !count || index >= count - 1,
            onClick: () => playback.selectRound(index + 1), children: <Glyph name="next" /> })}
        </div>
        <div className="round-player-play">
          {button({ label: "Back 5 seconds", shortcut: "Shift ←", keys: "Shift+ArrowLeft", disabled: !canPlay,
            onClick: () => playback.seek(seconds - 5), children: <Glyph name="back" size={18} /> })}
          {button({ label: playing ? "Pause" : "Play", shortcut: "Space", keys: "Space", className: "round-player-toggle",
            disabled: !canPlay, onClick: playback.toggle, children: <Glyph name={playing ? "pause" : "play"} size={18} /> })}
          {button({ label: speed > 1 ? `Fast forward, ${speed}x` : "Fast forward", className: "round-player-fast",
            pressed: speed > 1, disabled: !active, onClick: playback.fastForward, children: <>
              <Glyph name="fast" />{speed > 1 && <span className="round-player-speed">{speed}x</span>}
            </> })}
          <span className="sr-only" aria-live="polite">{speed === 1 ? "" : speed === 0.5 ? "Slow motion" : `${speed}x`}</span>
        </div>
        <div className="round-player-end">
          {round && duration !== null && (
            <span className="round-player-clock">
              <span>{clockLabel(seconds)}</span>
              <span className="round-player-total">
                <span aria-hidden="true"> / </span><span className="sr-only"> of </span>{clockLabel(duration)}
              </span>
            </span>
          )}
          {noteBar && active && button({ label: "Write while you watch", className: "round-player-note-toggle",
            pressed: noteBar.on, onClick: noteBar.toggle, children: <Glyph name="note" size={18} /> })}
          {button({ label: "Settings", className: "round-player-gear", buttonRef: gear, dialogOpen: open === "settings",
            onClick: () => setOpen(open === "settings" ? null : "settings"), children: <Glyph name="gear" size={18} /> })}
        </div>
      </div>
      {tip && <PlayerTip tip={tip} frame={frame} />}
      {open === "rounds" && pick && (
        <Popover anchor={roundButton} close={closePop} label="Pick rounds" align="start" className="round-player-pop"
          keepWith=".round-buy-card">
          {/* Picking leaves the pop-up open, so several rounds can be picked. */}
          <RoundChoices detail={detail} colours={colours} selected={round?.number} selectRound={selectRoundNumber}
            showResult={showResult} pick={pick} economy={economy} button={roundButton} />
          <div className="round-player-pop-foot">
            {showResult ? <RoundKey detail={detail} colours={colours} /> : <span />}
            <span className="round-player-pick-actions">
              <span className="sr-only" aria-live="polite">{pick.picked.length} of {pick.pickable.length} picked</span>
              <button type="button" className="button-quiet" disabled={pick.picked.length === pick.pickable.length}
                onClick={() => pick.setPicks(pick.pickable)}>All</button>
              <button type="button" className="button-quiet" disabled={!pick.picked.length}
                onClick={() => pick.setPicks([])}>Clear</button>
            </span>
          </div>
        </Popover>
      )}
      {open === "rounds" && !pick && (
        <Popover anchor={roundButton} close={closePop} label="Rounds" align="start" className="round-player-pop"
          keepWith=".round-buy-card">
          {/* A round picked with the mouse closes the pop-up and gives the focus back to the review, where Space plays
              it. The arrow keys go through the rounds and leave it open, and so does a tap, so the round's buy card shows
              on a touch screen; a tap outside closes both. */}
          <div onPointerDownCapture={event => { pickedBy.current = event.pointerType; }} onClick={event => {
            if (event.detail === 0 || pickedBy.current === "touch" || !(event.target as Element).closest("input[type=radio]")) return;
            closePop(false);
            document.getElementById("review-panel")?.focus({ preventScroll: true });
          }}>
            {/* Each round says how it ended to a screen reader where the result may be seen. */}
            <RoundChoices detail={detail} colours={colours} selected={round?.number} selectRound={selectRoundNumber}
              showResult={showResult} economy={economy} button={roundButton} />
          </div>
          {showResult && <RoundKey detail={detail} colours={colours} />}
        </Popover>
      )}
      {open === "settings" && (
        <Popover anchor={gear} close={closePop} label="Settings" className="settings-pop">{settingsMenu}</Popover>
      )}
    </section>
  );
}

/** One line under the rounds: what each colour means. */
function RoundKey({ detail, colours }: { detail: GameDetail; colours: TeamColours }) {
  return (
    <ul className="round-player-key" aria-label="Team colours">
      {detail.game.teams.map(team => (
        <li key={team.id} data-team={colours.get(team.id)}>
          <i /><b data-team={colours.get(team.id)}><TeamLogo name={team.name} className="review-monogram" />{team.name?.trim() || "Team unknown"}</b> won
        </li>
      ))}
    </ul>
  );
}
