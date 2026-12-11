import type { components } from "../../api/schema";
import type { Part, PlaceUsage, Side } from "./useUtilityState";

type UsualTime = components["schemas"]["UsualTime"];
type Count = components["schemas"]["UtilityCount"];
type RoundRef = components["schemas"]["RoundRef"];

export const sideWord: Record<Side, string> = { attacker: "attack", defender: "defense" };
const partWord: Record<Part, string> = { before_plant: "before the plant", after_plant: "after the plant" };

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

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

/** "(round 3 not known)": the rounds with no use whose inventory was not recorded, when there are any. */
const unknownText = (count: Count) => count.rounds_unknown.length ? ` (${roundsNamed(count.rounds_unknown)} not known)` : "";

/** "Kite used it in 11 of 12 defense rounds": who, how often and over which rounds. */
export function usedText(player: string, count: Count, side: Side | null, part: Part | null) {
  const played = count.rounds_played.length;
  if (!played) {
    return `${player} played no ${roundsWord(2, side, part)} on this agent, so there is nothing to count`;
  }
  const when = part ? ` ${partWord[part]}` : "";
  return `${player} used it${when} in ${count.rounds_used.length} of ${played} ${roundsWord(played, side, part)}${unknownText(count)}`;
}

/**
 * "Not used in this defense round.": an ability with a row and no use, over the rounds it was counted over. A round
 * whose inventory was not recorded is not known, never not used.
 */
export function notUsedText(count: Count, side: Side | null, part: Part | null) {
  const played = count.rounds_played.length;
  if (!played) return "No rounds to count over.";
  const when = part ? ` ${partWord[part]}` : "";
  const unknown = count.rounds_unknown;
  if (!unknown.length) return `Not used${when} in ${played === 1 ? "this" : `these ${played}`} ${roundsWord(played, side, part)}.`;
  if (unknown.length === played) {
    return `Not known whether it was used${when} in ${played === 1 ? "this" : `these ${played}`} ${roundsWord(played, side, part)}: the inventory was not recorded.`;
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

/** "11 of 12" on an ability tile, or no rounds to count over. */
export function countedOverText(count: Count) {
  return count.rounds_played.length ? `${count.rounds_used.length} of ${count.rounds_played.length}` : "No rounds";
}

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
