/**
 * Named thresholds for the per-match feedback. Every observation counts rounds of ONE match, so the bars below are
 * about not reporting coincidences, not about statistical strength. Nothing here makes an observation evidence about
 * how a team plays in general.
 */

/** Casts at or before this time after the barrier drop count as "opening" casts. */
export const OPENING_WINDOW_MS = 40_000;

/** Smallest n: the number of rounds in which the observation could have happened. Below it nothing is emitted. */
export const MIN_ELIGIBLE_ROUNDS = 3;

/** Smallest k: the number of those rounds in which it did happen. Below it nothing is emitted. */
export const MIN_OBSERVED_ROUNDS = 2;

/** Opening utility order is reported for sequences of 2 or 3 casts. */
export const MIN_SEQUENCE_LENGTH = 2;
export const MAX_SEQUENCE_LENGTH = 3;

/**
 * Two casts of the same ability count as "the same area" when their caster positions are at most this far apart, in
 * game units (every member of a group is within this distance of every other member).
 *
 * 600 is about 6 m if one unit is about 1 cm, which is roughly the VALORANT scale: in the synthetic Ascent sample two
 * neighbouring callouts such as A Lobby and A Main are about 1 900 units apart. Six metres is tighter than the gap
 * between neighbouring callouts, so casts from different callouts do not merge, and loose enough to absorb a step or
 * two of difference when the caster stood at the same line-up. It is a convention for "roughly the same place", not a
 * measured property of any map.
 */
export const CAST_AREA_RADIUS = 600;
