import type { components } from "../../api/schema";
import type { Part, PlaceUsage, Side, UtilityStats } from "./useUtilityState";
import type { UtilityView } from "./utilityView";

type UsualTime = components["schemas"]["UsualTime"];
type Count = components["schemas"]["UtilityCount"];
type RoundRef = components["schemas"]["RoundRef"];

export const sideWord: Record<Side, string> = { attacker: "attack", defender: "defense" };
const partWord: Record<Part, string> = { before_plant: "before the plant", after_plant: "after the plant" };

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const playerName = (player: { name: string | null } | undefined) => player?.name?.trim() || "Unknown player";
const roundList = (rounds: RoundRef[]) => rounds.map((round) => round.round_number).join(", ");

/** Seconds after the barriers dropped, as the in-game timer shows them. */
export function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const beforeBarriers = "before the barriers drop";

/**
 * "usually between 0:00 and 0:20", read from the service's summary. A negative time is during the buy phase, said as
 * the seconds before the barriers drop; 0:00 is the moment they drop, so a range that ends at 0:00 is not all before it.
 */
export function timeText(time: UsualTime) {
  const usually = time.covers === "middle_half" ? "usually " : "";
  const { from_seconds: from, to_seconds: to } = time;
  if (to < 0) {
    if (from === to) return `${usually}${plural(-from, "second")} ${beforeBarriers}`;
    return `${usually}between ${-from} and ${plural(-to, "second")} ${beforeBarriers}`;
  }
  if (from < 0) return `${usually}from ${plural(-from, "second")} ${beforeBarriers} to ${clock(to)}`;
  if (from === to) return `${usually}at ${clock(from)}`;
  return `${usually}between ${clock(from)} and ${clock(to)}`;
}

/** What the usual time was counted over: "5 of 8 timed uses" are in the range. */
export function timeCountText(time: UsualTime) {
  return `${time.uses_in_range} of ${plural(time.uses_timed, "timed use")}`;
}

/** The rounds a count is over, in words: "attack rounds with a plant". */
function roundsWord(count: number, side: Side | null, part: Part | null) {
  const rounds = `${side ? `${sideWord[side]} ` : ""}${count === 1 ? "round" : "rounds"}`;
  return part === "after_plant" ? `${rounds} with a plant` : rounds;
}

/** "round 3" or "rounds 2, 4". */
function roundsNamed(rounds: RoundRef[]) {
  return `${rounds.length === 1 ? "round" : "rounds"} ${rounds.map((round) => round.round_number).join(", ")}`;
}

/**
 * The rounds whether the ability was used is known for: every round counted over except the ones with no use and no
 * recorded inventory. Every count of use on the screen is over these, so a round that is not known is never a zero.
 */
const knownRounds = (count: Count) => count.rounds_played.length - count.rounds_unknown.length;

/** "this defense round" or "these 3 rounds". */
const theseRounds = (played: number, side: Side | null, part: Part | null) =>
  `${played === 1 ? "this" : `these ${played}`} ${roundsWord(played, side, part)}`;

/**
 * "Kite used it in 11 of 12 defense rounds": who, how often and over which rounds. Rounds that are not known are left
 * out of the count and named: "in 1 of 2 known rounds (round 3 not known)".
 */
export function usedText(player: string, count: Count, side: Side | null, part: Part | null, sideUnknown = false) {
  const played = count.rounds_played.length;
  if (!played) {
    if (sideUnknown) return `It is unknown whether ${player} played any ${roundsWord(2, side, part)} on this agent`;
    return `${player} played no ${roundsWord(2, side, part)} on this agent, so there is nothing to count`;
  }
  const when = part ? ` ${partWord[part]}` : "";
  const known = knownRounds(count);
  if (!known) return `Not known whether ${player} used it${when} in ${theseRounds(played, side, part)}`;
  const unknown = count.rounds_unknown;
  if (!unknown.length) return `${player} used it${when} in ${count.rounds_used.length} of ${played} ${roundsWord(played, side, part)}`;
  return `${player} used it${when} in ${count.rounds_used.length} of ${known} known ${roundsWord(known, side, part)} (${roundsNamed(unknown)} not known)`;
}

/**
 * "Not used in this defense round.": an ability with a row and no use, over the rounds it was counted over. A round
 * whose inventory was not recorded is not known, never not used.
 */
export function notUsedText(count: Count, side: Side | null, part: Part | null, sideUnknown = false) {
  const played = count.rounds_played.length;
  if (!played) return sideUnknown ? "Side not recorded. Uses on this side are unknown." : "No rounds to count over.";
  const when = part ? ` ${partWord[part]}` : "";
  const unknown = count.rounds_unknown;
  if (!unknown.length) return `Not used${when} in ${theseRounds(played, side, part)}.`;
  if (unknown.length === played) {
    return `Not known whether it was used${when} in ${theseRounds(played, side, part)}: the inventory was not recorded.`;
  }
  // The rounds the service named as used or not known are the only ones that are not a confirmed non-use.
  const key = (round: RoundRef) => `${round.game_id}|${round.round_number}`;
  const notUnused = new Set([...unknown, ...count.rounds_used].map(key));
  const unused = count.rounds_played.filter((round) => !notUnused.has(key(round)));
  return `Not used${when} in ${side ? `${sideWord[side]} ` : ""}${roundsNamed(unused)}; ${roundsNamed(unknown)} not known.`;
}

/** The filters an answer was counted for, in words: "attack rounds, before the plant". */
export function filtersText(side: Side | null, part: Part | null) {
  return `${side ? `${sideWord[side]} rounds` : "both sides"}, ${part ? partWord[part] : "the whole round"}`;
}

/** "11 of 12" from "11 of 12 known": a count of use over the known rounds, with "known" when some are not. */
function knownCountText(used: number, count: Count) {
  return `${used} of ${knownRounds(count)}${count.rounds_unknown.length ? " known" : ""}`;
}

/** "11 of 12 rounds" or "2 of 3 known rounds", for a screen reader. */
function knownCountLabel(used: number, count: Count) {
  const known = knownRounds(count);
  return `${used} of ${count.rounds_unknown.length ? `${known} known ${known === 1 ? "round" : "rounds"}` : plural(known, "round")}`;
}

/** "11 of 12" on an ability tile, "2 of 3 known" when some rounds are not known, or why there is no count. */
export function countedOverText(count: Count, sideUnknown = false) {
  if (!count.rounds_played.length) return sideUnknown ? "Not known" : "No rounds";
  return knownRounds(count) ? knownCountText(count.rounds_used.length, count) : "Not known";
}

/** What an ability tile's count says, for a screen reader. */
export function countedOverLabel(count: Count, sideUnknown = false) {
  const played = count.rounds_played.length;
  if (!played) return sideUnknown ? "not known: side not recorded" : "no rounds to count over";
  if (!knownRounds(count)) return `not known in ${plural(played, "round")}: the inventory was not recorded`;
  const unknown = count.rounds_unknown.length;
  return `used in ${knownCountLabel(count.rounds_used.length, count)}${unknown ? `, ${plural(unknown, "round")} not known` : ""}`;
}

/** "5 of 12" on a place row: the rounds with a use here, over the known rounds of the ability's count. */
export const placeCountText = (place: PlaceUsage, count: Count) => knownCountText(place.rounds_used.length, count);

/** "used here in 5 of 12 rounds, 7 uses", for a screen reader. Utility placed from afar was only cast from here. */
export const placeCountLabel = (place: PlaceUsage, count: Count, afar = false) =>
  `${afar ? "cast from here" : "used here"} in ${knownCountLabel(place.rounds_used.length, count)}, ${plural(place.use_count, "use")}`;

export function placeLabel(place: Pick<PlaceUsage, "place" | "status">) {
  if (place.status === "named" && place.place) return place.place;
  return place.status === "elsewhere" ? "Elsewhere" : "Place unknown";
}

const placeDetails: Record<PlaceUsage["status"], string | undefined> = {
  named: undefined,
  elsewhere: "no named place near",
  no_position: "no position",
  no_named_places: "map has no named places",
};

/** Why a place has no name, beside its label. */
export const placeDetail = (status: PlaceUsage["status"]) => placeDetails[status];

/**
 * Rounds and uses that are missing from the counts, and why. Nothing is left out without saying so. The side is the
 * one the answer was counted for, which differs from the one picked while the next answer loads. `positions: false`
 * leaves out the uses with no recorded position, for a picture that says them itself.
 */
export function utilityNotes(stats: UtilityStats, view: UtilityView, { positions = true } = {}) {
  const notes: string[] = [];
  const { player, ability } = view;
  const side = stats.filters.side;
  if (player?.rounds_without_inventory.length) {
    const rounds = player.rounds_without_inventory;
    notes.push(`Inventory not recorded in ${plural(rounds.length, "round")} (${roundList(rounds)}), so an ability not used there is unknown, not unused.`);
  }
  if (ability) {
    const uses = ability.row.uses;
    const noPosition = uses.filter((use) => !use.cast_position).length;
    if (noPosition && positions) notes.push(`${plural(noPosition, "use")} with no recorded position ${noPosition === 1 ? "is" : "are"} not on the map.`);
    const untimed = ability.row.overall.uses_untimed;
    if (untimed) notes.push(`${plural(untimed, "use")} ${untimed === 1 ? "has" : "have"} no time, because the round did not record when the barriers dropped.`);
    if (!side) {
      const noSide = uses.filter((use) => !use.side).length;
      if (noSide) notes.push(`${plural(noSide, "use")} in rounds with no recorded side ${noSide === 1 ? "is" : "are"} counted only with both sides.`);
    }
  }
  // A player whose team is not confirmed has no face to pick, so their uses are noted for the whole game.
  const left = stats.excluded_uses.length;
  if (left) {
    const rounds = stats.excluded_use_rounds;
    notes.push(`${plural(left, "use")} left out because the player's team could not be confirmed (${rounds.length === 1 ? "round" : "rounds"} ${roundList(rounds)}).`);
  }
  const noTimeline = stats.excluded_rounds.filter((round) => round.reason === "no_timeline");
  if (noTimeline.length) {
    notes.push(`${noTimeline.length === 1 ? "Round" : "Rounds"} ${roundList(noTimeline)} left out: no recording of what happened.`);
  }
  const badTimes = stats.excluded_rounds.filter((round) => round.reason === "times_unusable");
  if (badTimes.length) {
    notes.push(`${badTimes.length === 1 ? "Round" : "Rounds"} ${roundList(badTimes)} left out: some event times were missing or out of order.`);
  }
  const noSide = stats.excluded_rounds.filter((round) => round.reason === "no_side" && round.team_id === view.teamId);
  if (noSide.length) {
    notes.push(`${noSide.length === 1 ? "Round" : "Rounds"} ${roundList(noSide)}: side not recorded, so not in the attack or defense counts.`);
  }
  return notes;
}
