import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { ApiError, getLiveTicket } from "../api/client";
import type { components } from "../api/schema";
import type { MapProjection } from "../map/projection";
import type { ZoomStore } from "../map/zoom";
import { catchUpDrawings } from "../review/draw/useDrawingEditor";
import { useRoom } from "../share/room";
import type { LiveSpot } from "./messages";
import { LiveRoom } from "./room";
import { liveZoomOf, momentNow, placeOf, playerSpeed, sameZoom, spotKey, zoomViewOf } from "./spot";

type Round = components["schemas"]["Round"];
type Evaluation = LiveSpot["evaluation"];

/** How far apart two clocks may run before the follower jumps to the leader's moment, in seconds. */
export const jumpOver = .5;
/** Two paused moments closer than this are the same, in seconds. */
const sameMoment = .001;
/** A move counts as the person's own only soon after they pressed, clicked, scrolled or typed. */
const ownMoveWithin = 1_000;
/** At most this many spots a second: a drag of the timeline or the map sends the latest of them. */
const spotEvery = 100;
/** How much faster or slower the follower's clock runs to catch up a small drift. */
const mostNudge = .2;

/** How the review goes where someone else is: each part of the spot, set as the review sets it. */
export interface LiveAppliers {
  tab: (tab: LiveSpot["tab"]) => void;
  /** Opens a round at a moment, playing or paused. */
  moment: (roundIndex: number, seconds: number, playing: boolean) => void;
  speed: (speed: 0.5 | 1 | 2 | 4) => void;
  /** Runs the clock a little faster or slower, 1 for normal, to catch up a small drift. */
  nudge: (rate: number) => void;
  utility: (choice: NonNullable<LiveSpot["utility"]>) => void;
  heatmap: (choice: NonNullable<LiveSpot["heatmap"]>) => void;
  stats: (stats: NonNullable<LiveSpot["stats"]>) => void;
  evaluation: (mode: Evaluation) => void;
}

export interface LiveReviewState {
  gameId: string;
  rounds: Round[] | null;
  tab: LiveSpot["tab"];
  roundIndex: number;
  roundNumber: number | null;
  seconds: number;
  duration: number | null;
  playing: boolean;
  /** Playing, and the clock runs now: not while the round loads or the time slider is dragged. */
  running: boolean;
  /** The round on screen didn't load, so it stopped playing. */
  roundFailed: boolean;
  speed: number;
  evaluation: Evaluation;
  askOpen: boolean;
  /** The filters of the tab on screen, as the service's shapes. */
  utility: LiveSpot["utility"];
  heatmap: LiveSpot["heatmap"];
  stats: LiveSpot["stats"];
  zoom: ZoomStore;
  mapStage: RefObject<HTMLElement | null>;
  projection: MapProjection | null;
  apply: LiveAppliers;
  /** Reads the evaluation again, as someone else may have saved it, and sends what could not be saved meanwhile. */
  catchUpEvaluation: () => Promise<void>;
  /** Only reads the evaluation again. */
  readEvaluation: () => Promise<void>;
}

type Sent = { spot: LiveSpot; at: number };
/** The page as it was on the render before, by this page's clock, with play or pause as the person set it. */
type Before = { spot: LiveSpot; running: boolean; at: number };
type Applied = { id: string; at: number };

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Whether the Replay went to another moment of the same round since the render before, not by its clock running.
 * With the clock stopped, as while the line is dragged, any step is one: a slow drag is many small ones. */
function seeked(previous: Before, spot: LiveSpot, clock: number, duration: number | null) {
  const was = previous.spot;
  const expected = momentNow({ ...was, playing: previous.running }, previous.at, clock, duration);
  return spot.tab === "Replay" && was.tab === "Replay" && was.round_number === spot.round_number
    && Math.abs(spot.seconds - expected) > (previous.running ? jumpOver : sameMoment);
}

/** Whether the page went somewhere since the render before: another tab, round, filter, play or pause, speed, or a
 * seek on the Replay. Run by the person, as take control moved nothing. */
function movedItself(previous: Before, spot: LiveSpot, clock: number, duration: number | null) {
  const was = previous.spot;
  return was.tab !== spot.tab || was.round_number !== spot.round_number || was.playing !== spot.playing
    || playerSpeed(was.speed) !== playerSpeed(spot.speed) || !same(was.utility, spot.utility)
    || !same(was.heatmap, spot.heatmap) || !same(was.stats, spot.stats) || seeked(previous, spot, clock, duration);
}

/** A ticket refused by the service itself: it is there, and only the live connection is out of reach. */
const fromService = (cause: unknown) => cause instanceof ApiError && cause.fromService;

function boardSize(stage: HTMLElement | null) {
  const box = stage?.querySelector(".map-board")?.getBoundingClientRect();
  return box?.width && box.height ? { width: box.width, height: box.height } : null;
}

/**
 * The review in a shared game (docs/LIVE_SHARING.md): the live connection while the page is in a room, this page's
 * spot sent when it changes, and take control, which puts the review where the person followed is and keeps it there.
 * With no room nothing is opened and nothing changes. Returns the room for the bubbles, cursors and drawings.
 */
export function useLiveReview(state: LiveReviewState): LiveRoom | null {
  const { room: shared, setRoom } = useRoom();
  const roomId = shared?.id ?? null;
  const live = useMemo(() => roomId ? new LiveRoom(roomId, { ticket: getLiveTicket, answered: fromService }) : null, [roomId]);
  // The latest of everything, for the listeners and timers.
  const now = useRef(state);
  useLayoutEffect(() => { now.current = state; });

  const onRole = useEffectEvent((role: components["schemas"]["Role"]) => {
    if (shared && shared.role !== role) setRoom({ ...shared, role });
  });
  const onClosed = useEffectEvent(() => setRoom(null));
  // Someone else saved: this page reads it, and a save of its own that failed meanwhile goes out now, as the service is
  // there. The live connection can stay up while the page's requests fail, so this can't wait for `welcome`.
  const onWork = useEffectEvent((kind: components["schemas"]["WorkKind"]) => {
    if (kind === "evaluation") {
      state.catchUpEvaluation();
      return;
    }
    // Drawings let go of turn into the saved ones once these are read, a frame later so they never blink.
    void catchUpDrawings(state.gameId).finally(() => requestAnimationFrame(() => live?.clearLandings()));
  });

  // While this page was not connected, others may have saved without it hearing, and its own saves may have failed.
  const onArrived = useEffectEvent(() => {
    void state.catchUpEvaluation();
    void catchUpDrawings(state.gameId);
  });
  // Every few seconds while the connection can't be made, it only reads: a save that failed keeps to its own waits,
  // which grow.
  const catchUp = useEffectEvent(() => Promise.all([state.readEvaluation(), catchUpDrawings(state.gameId, false)]));
  // The internet back, or the page back in sight: an evaluation save that failed meanwhile goes out. The drawings try
  // again by themselves.
  const onBack = useEffectEvent(() => {
    if (document.visibilityState === "visible") state.catchUpEvaluation();
  });

  // Someone the owner invited is here, so they have joined: the Share list says so without asking the service.
  const onPeople = useEffectEvent(() => {
    if (shared?.role !== "owner" || !live) return;
    const joins = (id: string) => live.people.get(id);
    if (!shared.members.some((member) => !member.joined && joins(member.id))) return;
    setRoom({
      ...shared,
      members: shared.members.map((member) => {
        const here = member.joined ? undefined : joins(member.id);
        return here ? { ...member, joined: true, name: here.name } : member;
      }),
    });
  });

  // The owner's list, as their other tabs changed it: the Share pop-up shows it, open or opened again.
  const onMembers = useEffectEvent((members: components["schemas"]["Member"][]) => {
    if (shared?.role !== "owner" || same(shared.members, members)) return;
    setRoom({ ...shared, members });
  });

  useEffect(() => {
    if (!live) return;
    live.setHooks({ role: onRole, closed: onClosed, work: onWork, arrived: onArrived, members: onMembers, catchUp });
    const stopPeople = live.subscribe("people", onPeople);
    live.start();
    window.addEventListener("online", onBack);
    document.addEventListener("visibilitychange", onBack);
    return () => {
      stopPeople();
      live.stop();
      window.removeEventListener("online", onBack);
      document.removeEventListener("visibilitychange", onBack);
    };
  }, [live]);

  // This page's spot: sent when something in it changes, not on every tick of the clock.
  const sent = useRef<Sent | null>(null);
  const spotTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spotOf = (from: LiveReviewState): LiveSpot => ({
    tab: from.tab, round_number: from.roundNumber, seconds: Math.max(0, from.seconds), playing: from.running,
    speed: from.speed, evaluation: from.evaluation, utility: from.utility ?? null, heatmap: from.heatmap ?? null,
    stats: from.stats ?? null, zoom: liveZoomOf(from.zoom.get(), from.projection), following: live?.following ?? null,
  });
  const sendSpot = useEffectEvent(() => {
    if (!live) return;
    const wait = sent.current ? sent.current.at + spotEvery - performance.now() : 0;
    if (wait > 0) {
      spotTimer.current ??= setTimeout(() => {
        spotTimer.current = null;
        sendSpot();
      }, wait);
      return;
    }
    const spot = spotOf(now.current);
    sent.current = { spot, at: performance.now() };
    live.setSpot(spot);
  });
  useEffect(() => () => {
    if (spotTimer.current) clearTimeout(spotTimer.current);
  }, []);

  // Take control: what was applied last, and the page as it was on the render before, to tell the person's own moves
  // from the ones take control made.
  const applied = useRef<Applied | null>(null);
  const before = useRef<Before | null>(null);
  const lastJump = useRef(0);
  // How the person followed has the evaluation, as last put here. Opening or closing your own doesn't end take control,
  // so you can add to it while you follow, and it only moves again when theirs does.
  const evaluationSeen = useRef<{ id: string; mode: Evaluation } | null>(null);
  const lastInput = useRef(-Infinity);
  // When take control, or the page itself, last moved this page. What settles after that, such as a view's own filters
  // as it opens, or the pause as the page is hidden, is no move of the person's, unless they did something since.
  const lastApplied = useRef(-Infinity);
  const applyingZoom = useRef(false);

  // Ask stays private. Retry only the skipped evaluation when it closes, without replaying the rest of the spot.
  const followEvaluation = useEffectEvent((id: string, mode: Evaluation) => {
    const page = now.current;
    const seen = evaluationSeen.current;
    if (seen?.id === id && seen.mode === mode) return;
    if (page.askOpen && mode !== "closed") {
      evaluationSeen.current = null;
      return;
    }
    evaluationSeen.current = { id, mode };
    if (mode !== page.evaluation) page.apply.evaluation(mode);
  });

  /** Puts the review where `spot` is. Only what differs is set, so nothing moves for nothing. */
  const apply = useEffectEvent((id: string, spot: LiveSpot, at: number) => {
    const page = now.current;
    const { apply: set } = page;
    lastApplied.current = performance.now();
    if (spot.tab !== page.tab) set.tab(spot.tab);
    const index = spot.round_number === null ? page.roundIndex
      : page.rounds?.findIndex((round) => round.number === spot.round_number) ?? -1;
    const duration = index === page.roundIndex ? page.duration : null;
    const moment = momentNow(spot, at, performance.now(), duration);
    // Paused, both show the very same moment: a player is alive on both screens or on neither.
    if (index >= 0 && (index !== page.roundIndex || spot.playing !== page.playing
      || Math.abs(moment - page.seconds) > (spot.playing ? jumpOver : sameMoment))) {
      set.moment(index, moment, spot.playing);
      lastJump.current = performance.now();
    }
    const speed = playerSpeed(spot.speed);
    if (speed !== playerSpeed(page.speed)) set.speed(speed);
    if (spot.utility && spot.tab === "Utility" && !same(spot.utility, page.utility)) set.utility(spot.utility);
    if (spot.heatmap && spot.tab === "Heatmap" && !same(spot.heatmap, page.heatmap)) set.heatmap(spot.heatmap);
    if (spot.stats && spot.tab === "Stats" && !same(spot.stats, page.stats)) set.stats(spot.stats);
    followEvaluation(id, spot.evaluation);
    const mine = liveZoomOf(page.zoom.get(), page.projection);
    if (!sameZoom(mine, spot.zoom ?? null, page.projection)) {
      applyingZoom.current = true;
      try {
        page.zoom.set(zoomViewOf(spot.zoom, page.projection, boardSize(page.mapStage.current)));
      } finally {
        applyingZoom.current = false;
      }
    }
  });

  const follow = useEffectEvent(() => {
    const leader = live?.leader();
    if (!leader?.spot) {
      applied.current = null;
      evaluationSeen.current = null;
      now.current.apply.nudge(1);
      return;
    }
    if (applied.current?.id === leader.id && applied.current.at === leader.spotAt) return;
    applied.current = { id: leader.id, at: leader.spotAt };
    apply(leader.id, leader.spot, leader.spotAt);
  });

  useEffect(() => {
    if (!live) return;
    const stopPeople = live.subscribe("people", follow);
    const stopFollow = live.subscribe("follow", () => {
      applied.current = null;
      evaluationSeen.current = null;
      follow();
      sendSpot();
    });
    return () => {
      stopPeople();
      stopFollow();
    };
  }, [live]);

  // Pressing, clicking, scrolling and typing are what the person does themselves: a move soon after one is theirs.
  useEffect(() => {
    if (!live) return;
    const noted = () => { lastInput.current = performance.now(); };
    const events = ["pointerdown", "click", "input", "keydown", "wheel", "touchstart"] as const;
    events.forEach((name) => document.addEventListener(name, noted, { capture: true, passive: true }));
    // Escape ends take control, unless it closes a pop-up first.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !live.following || event.defaultPrevented
        || document.querySelector(".review-pop, [role='dialog']")) return;
      live.stopControl();
    };
    document.addEventListener("keydown", escape);
    // Back on the page, the review goes where the person followed is now. Hidden, the page pauses by itself.
    const visible = () => {
      if (document.visibilityState === "visible") {
        applied.current = null;
        follow();
      } else lastApplied.current = performance.now();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      events.forEach((name) => document.removeEventListener(name, noted, { capture: true }));
      document.removeEventListener("keydown", escape);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [live]);

  // Zooming or moving the map: a spot goes out, and zooming yourself ends take control. A turn of the map ("View from")
  // shows the same part of the map, so it is no move.
  useEffect(() => {
    if (!live) return;
    const page = now.current;
    let last = liveZoomOf(page.zoom.get(), page.projection);
    return page.zoom.subscribe(() => {
      const mine = applyingZoom.current;
      // After the map has drawn with its new turn, so the zoom is read with the turn it was set for.
      queueMicrotask(() => {
        const { zoom, projection } = now.current;
        const next = liveZoomOf(zoom.get(), projection);
        if (sameZoom(last, next, projection)) {
          last = next;
          return;
        }
        last = next;
        if (!mine && live.following) live.stopControl();
        sendSpot();
      });
    });
  }, [live]);

  // A round that didn't load stops by itself, and once it loads again after "Try again", plays on with the person
  // followed. Neither is a move of the person's, though they pressed something. Picking another round in its place is.
  const failedBefore = useRef(state.roundFailed ? state.roundNumber : null);
  useLayoutEffect(() => {
    const failed = state.roundFailed ? state.roundNumber : null;
    const before = failedBefore.current;
    if (!live || before === failed) return;
    failedBefore.current = failed;
    if (failed === null && before !== state.roundNumber) return;
    lastApplied.current = performance.now();
    if (failed !== null) return;
    applied.current = null;
    follow();
  }, [live, state.roundFailed, state.roundNumber]);

  // Every render: where this page is, the spot when it changed, and take control kept up.
  useLayoutEffect(() => {
    if (!live) return;
    const page = now.current;
    const place = placeOf(page.tab, page.roundNumber);
    live.setHere({ place, tab: page.tab, roundNumber: page.roundNumber, evaluation: page.evaluation, askOpen: page.askOpen });
    const sending = spotOf(page);
    const last = sent.current;
    const clock = performance.now();
    // Paused, any other moment goes out: the others show this very moment.
    if (!last || spotKey(last.spot) !== spotKey(sending)
      || Math.abs(momentNow(last.spot, last.at, clock) - sending.seconds) > (sending.playing ? .35 : 0)) sendSpot();

    // The person's moves are told by play and pause as they set them, not by a round that is still loading.
    const spot = { ...sending, playing: page.playing };
    const leader = live.leader();
    const previous = before.current;
    before.current = { spot, running: sending.playing, at: clock };
    const own = clock - lastInput.current < ownMoveWithin && lastInput.current > lastApplied.current;
    if (!leader?.spot) {
      // Taking control of someone in a circle where this page is the one that stays: a move of its own ends it here
      // too, as for everyone else.
      if (live.following && previous && own && movedItself(previous, spot, clock, page.duration)) live.stopControl();
      page.apply.nudge(1);
      return;
    }
    const theirs = leader.spot;
    // A part of the page that moved away from where the leader is now was moved by the person.
    if (previous && own) {
      const moved = (pick: (spot: LiveSpot) => unknown) =>
        !same(pick(previous.spot), pick(spot)) && !same(pick(spot), pick(theirs));
      const sameTab = spot.tab === theirs.tab;
      const duration = page.roundNumber === theirs.round_number ? page.duration : null;
      const drift = Math.abs(spot.seconds - momentNow(theirs, leader.spotAt, clock, duration));
      // Going to another moment yourself, even one second, away from theirs.
      if (moved((s) => s.tab) || moved((s) => s.round_number) || moved((s) => s.playing)
        || moved((s) => playerSpeed(s.speed))
        || (sameTab && moved((s) => s.utility)) || (sameTab && moved((s) => s.heatmap)) || (sameTab && moved((s) => s.stats))
        || (seeked(previous, spot, clock, page.duration) && drift > sameMoment && clock - lastJump.current > 300)) {
        live.stopControl();
        page.apply.nudge(1);
        return;
      }
    }
    if (!page.askOpen && !evaluationSeen.current) followEvaluation(leader.id, theirs.evaluation);
    // The clocks: a small drift is caught up gently, a large one with a jump.
    if (theirs.tab !== "Replay" || theirs.round_number !== page.roundNumber || !theirs.playing || !page.playing) {
      page.apply.nudge(1);
      if (theirs.playing !== page.playing && !own && clock - lastJump.current > 500) {
        applied.current = null;
        follow();
      }
      return;
    }
    const drift = page.seconds - momentNow(theirs, leader.spotAt, clock, page.duration);
    if (Math.abs(drift) > jumpOver) {
      if (clock - lastJump.current > 500) {
        applied.current = null;
        follow();
      }
      return;
    }
    page.apply.nudge(1 - Math.max(-mostNudge, Math.min(mostNudge, drift * .6)));
  });

  return live;
}
