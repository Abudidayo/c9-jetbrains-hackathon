import { spreadOut } from "../review/roundMarks";
import { personColours } from "./messages";
import type { LiveRoom, Person } from "./room";
import { momentNow } from "./spot";

export const colourOf = (person: Pick<Person, "colour">) => personColours[person.colour] ?? personColours[0];
export const initialOf = (name: string) => [...name.trim()][0]?.toUpperCase() ?? "?";

/** A bubble's width on the timeline, with the room kept between two at the same moment so each can be clicked. */
const BUBBLE = 16;
const GAP = 3;
/** Your own handle on the timeline, with a little room on both sides. */
const HANDLE = 20;

/** The people on the Replay in this round, in the order they came. */
export function inRound(room: LiveRoom, roundNumber: number | undefined): Person[] {
  if (roundNumber === undefined) return [];
  return [...room.people.values()].filter((person) => person.spot?.tab === "Replay" && person.spot.round_number === roundNumber);
}

/**
 * Where each bubble goes on a timeline `width` pixels wide: at its person's moment, moved apart where they crowd. `mine`
 * is where your own handle is: a bubble never goes under it, but right beside it. Someone at your moment, as while you
 * follow them, is on its right, unless the round ends there.
 */
export function bubblePlaces(people: Person[], now: number, duration: number, width: number, mine: number,
  following: string | null = null) {
  const moments = people.map((person) => ({
    id: person.id,
    x: duration > 0 ? Math.max(0, Math.min(1, momentNow(person.spot!, person.spotAt, now, duration) / duration)) * width : 0,
  })).sort((a, b) => a.x - b.x);
  const places = new Map<string, number>();
  const size = BUBBLE + GAP;
  const [before, after] = [Math.max(0, mine - HANDLE / 2), Math.min(width, mine + HANDLE / 2)];
  const fits = (count: number, room: number) => count * size <= room;
  let left = moments.filter((item) => item.x < mine - 1 && item.id !== following);
  let right = moments.filter((item) => !left.includes(item));
  if (!fits(right.length, width - after)) [left, right] = [moments, []];
  else if (!fits(left.length, before)) [left, right] = [[], moments];
  const put = (side: typeof moments, from: number, room: number) =>
    spreadOut(side.map((item) => item.x - from), side.map(() => size), room)
      .forEach(({ x }, index) => places.set(side[index].id, from + x));
  put(left, 0, before);
  put(right, after, width - after);
  return places;
}
