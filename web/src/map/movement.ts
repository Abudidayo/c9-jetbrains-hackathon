// How a player moves on the map between the places the feed recorded for them. The feed records a place only when an
// event happens, so between two records the map either estimates the way (Smooth) or shows only what was recorded
// (Recorded spots, Routes). Times are in microseconds, places in the game's centimetres.
import type { GamePoint } from "./types";

export type Movement = "smooth" | "recorded" | "routes";
export const movements: readonly Movement[] = ["smooth", "recorded", "routes"];

/** VALORANT's fastest run, with the knife out: 6.75 metres a second. */
export const RUN_SPEED = 675;
/** Smooth: how long a player takes to speed up from standing, or to slow down to a stop, at most. */
const RAMP_SECONDS = .4;
/** Smooth: a turn sharper than this at a recorded place is taken from a stop. */
const SHARP_TURN = Math.PI / 4;
/** Recorded spots: how many earlier places the trail shows, and for how long after the player left each. */
export const TRAIL_SPOTS = 4;
export const TRAIL_SECONDS = 6;
/** Smooth: the facing turns toward the way of travel, most of the way in about this many seconds. */
const FACING_SECONDS = .3;
const FACING_STEP = 50_000;
/** Smooth: slower than this, in centimetres a second, a player counts as standing and the facing holds. A slow
 *  estimated walk over a long time between records still has a way of travel. */
const STANDING_SPEED = 1;

/** A place recorded for a player, at the time it was recorded. Standing still, they can have the same one again. */
export interface Spot {
  time: number;
  position: GamePoint;
  /** The feed recorded this place at this time. False when Replay had to place the event at another time, or the
   *  player was reported there only at their death. */
  exact: boolean;
  /** The player is alive with a known place from here until the next spot, so Smooth can move them along. */
  moves: boolean;
}

/** Smooth: the straight way from one spot to the next, over the whole time between them. */
export interface Stretch {
  from: Spot;
  to: Spot;
  seconds: number;
  /** Centimetres. */
  distance: number;
  /** Seconds spent speeding up at the start and slowing down at the end. */
  rampIn: number;
  rampOut: number;
  /** Centimetres a second between the ramps. */
  cruise: number;
  /** Even a run can't get there in time, or the time of the next spot isn't exact: the way is unknown. */
  uncertain: boolean;
}

const distance = (a: GamePoint, b: GamePoint) => Math.hypot(b.x - a.x, b.y - a.y);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const direction = (stretch: { from: Spot; to: Spot }) =>
  Math.atan2(stretch.to.position.y - stretch.from.position.y, stretch.to.position.x - stretch.from.position.x);

/**
 * One stretch per spot, to the next spot, or null where the player doesn't move on from it. A stretch with a known way
 * never goes faster than a run. An uncertain one is crossed at an even pace over its whole time, which can be faster
 * than a run; the map draws the player's icon dashed while on it (docs/API_CONTRACT.md).
 */
export function planStretches(spots: readonly Spot[]): (Stretch | null)[] {
  const plain = spots.map((from, index) => {
    const to = spots[index + 1];
    if (!from.moves || !to) return null;
    const length = distance(from.position, to.position);
    if (!length) return null; // They stand still.
    const seconds = (to.time - from.time) / 1_000_000;
    return { from, to, seconds, distance: length, uncertain: !to.exact || length > RUN_SPEED * seconds };
  });
  // A player keeps their pace through a recorded place when they go on the same way. Otherwise they stop there.
  const flows = (a: (typeof plain)[number] | undefined, b: (typeof plain)[number] | undefined) =>
    Boolean(a && b && !a.uncertain && !b.uncertain && Math.abs(wrap(direction(b) - direction(a))) <= SHARP_TURN);
  return plain.map((stretch, index) => {
    if (!stretch) return null;
    if (stretch.uncertain) return { ...stretch, rampIn: 0, rampOut: 0, cruise: stretch.distance / stretch.seconds };
    let rampIn = flows(plain[index - 1], stretch) ? 0 : Math.min(RAMP_SECONDS, stretch.seconds / 3);
    let rampOut = flows(stretch, plain[index + 1]) ? 0 : Math.min(RAMP_SECONDS, stretch.seconds / 3);
    let cruise = stretch.distance / (stretch.seconds - (rampIn + rampOut) / 2);
    if (cruise > RUN_SPEED) {
      // Shorter ramps, so the player never goes faster than a run.
      const scale = 2 * (stretch.seconds - stretch.distance / RUN_SPEED) / (rampIn + rampOut);
      rampIn *= scale;
      rampOut *= scale;
      cruise = RUN_SPEED;
    }
    return { ...stretch, rampIn, rampOut, cruise };
  });
}

/** Centimetres along the stretch after `seconds`. */
export function travelled(stretch: Stretch, seconds: number) {
  const { seconds: total, rampIn, rampOut, cruise } = stretch;
  if (seconds <= 0) return 0;
  if (seconds >= total) return stretch.distance;
  if (seconds < rampIn) return cruise * seconds * seconds / (2 * rampIn);
  if (seconds <= total - rampOut) return cruise * (seconds - rampIn / 2);
  const left = total - seconds;
  return stretch.distance - cruise * left * left / (2 * rampOut);
}

/** Centimetres a second after `seconds`. */
export function speedAt(stretch: Stretch, seconds: number) {
  const { seconds: total, rampIn, rampOut, cruise } = stretch;
  if (seconds < 0 || seconds > total) return 0;
  if (seconds < rampIn) return cruise * seconds / rampIn;
  if (seconds <= total - rampOut) return cruise;
  return cruise * (total - seconds) / rampOut;
}

export function placeOn(stretch: Stretch, seconds: number): GamePoint {
  const fraction = travelled(stretch, seconds) / stretch.distance;
  const { from: { position: from }, to: { position: to } } = stretch;
  return { x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction };
}

/** The latest spot at or before `time`, or -1. */
export function spotIndex(spots: readonly Spot[], time: number) {
  let start = 0;
  let end = spots.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (spots[middle].time <= time) start = middle + 1;
    else end = middle;
  }
  return start - 1;
}

/**
 * Smooth: which way the player faces at each time, in the game's radians, or null before they first move. It turns
 * toward the way they travel, a little at a time, and holds while they stand or their way is unknown. It is worked out
 * from the round's start in fixed steps, so the same moment always faces the same way, however the coach got there.
 */
export function facingTrack(spots: readonly Spot[], stretches: readonly (Stretch | null)[]) {
  const start = spots[0]?.time ?? 0;
  const steps = spots.length ? Math.floor((spots[spots.length - 1].time - start) / FACING_STEP) + 2 : 0;
  const values = new Float64Array(steps).fill(NaN);
  const share = 1 - Math.exp(-FACING_STEP / 1_000_000 / FACING_SECONDS);
  let facing = NaN;
  let index = 0;
  for (let step = 0; step < steps; step++) {
    const time = start + step * FACING_STEP;
    while (index + 1 < spots.length && spots[index + 1].time <= time) index++;
    const stretch = stretches[index];
    if (stretch && !stretch.uncertain && speedAt(stretch, (time - stretch.from.time) / 1_000_000) > STANDING_SPEED) {
      const target = direction(stretch);
      facing = Number.isNaN(facing) ? target : wrap(facing + wrap(target - facing) * share);
    }
    values[step] = facing;
  }
  return (time: number): number | null => {
    const at = (time - start) / FACING_STEP;
    if (!steps || at < 0) return null;
    const step = Math.min(Math.floor(at), steps - 1);
    const here = values[step];
    const next = values[step + 1];
    if (Number.isNaN(here)) return null;
    if (next === undefined || Number.isNaN(next)) return here;
    return wrap(here + wrap(next - here) * (at - step));
  };
}
