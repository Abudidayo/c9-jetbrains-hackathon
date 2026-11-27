import type { Point } from "@/contract/match-timeline";

export type { Point };

/**
 * What the playback knows about one player at one moment.
 *  - `alive`: a real position, interpolated between the two samples around the time.
 *  - `unknown`: the position is not known (before the first sample, inside a gap, after the track ended without a
 *    kill). `lastKnown` is the last real position, if any. Never drawn as a live position.
 *  - `dead`: a kill event names the player as the victim and its time has passed. `position` is where they died.
 *  - `not_tracked`: the round has no track for this player (and no death for them yet).
 */
export type PlayerStatus = "alive" | "unknown" | "dead" | "not_tracked";

export interface PlayerState {
  playerId: string;
  status: PlayerStatus;
  /** `alive`: the live position. `dead`: where they died (null when no position is known). Otherwise null. */
  position: Point | null;
  /** `unknown` only: the last position a sample gave before the player became unknown (null if there was none). */
  lastKnown: Point | null;
  /** `dead` only: the round time of the death, for fading the marker. */
  diedAtMs: number | null;
}

/** The kinds of round event, as in the contract. */
export type RoundEventType = "ability_cast" | "kill" | "plant" | "defuse";

/** One round event in the form playback uses (sorted, with a stable index into `round.events`). */
export interface RoundEvent {
  /** Index into `round.events`. Unique within the round, so identical `tMs` never collide. */
  index: number;
  type: RoundEventType;
  tMs: number;
  /** The actor: caster, killer, planter or defuser. Null when the source did not name one. */
  playerId: string | null;
  /** Kills only. */
  victimId: string | null;
  /**
   * Where to draw the event on the map: the caster's position for a cast (never where the ability landed), the
   * killer's position for a kill, the spike position for plant and defuse. Null when the source gave none.
   */
  position: Point | null;
  /** Kills only: the victim's position. */
  victimPosition: Point | null;
  /** Casts only. */
  ability: { slot: "Grenade" | "Ability1" | "Ability2" | "Ultimate" | null; name: string | null } | null;
  /** Plants only. */
  site: "A" | "B" | "C" | null;
}

/** A track as the engine reads it: sorted parallel arrays plus what was worked out about it once. */
export interface TrackIndex {
  playerId: string;
  t: readonly number[];
  x: readonly number[];
  y: readonly number[];
  length: number;
  /** A gap between two samples longer than this means "position unknown". Infinity when it cannot be told. */
  maxGapMs: number;
  /** Time of the first kill event naming this player as the victim, or null. */
  deathMs: number | null;
  /** Where they died (null when unknown), valid when `deathMs` is not null. */
  deathPosition: Point | null;
}
