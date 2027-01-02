import { spreadOut } from "../review/roundMarks";
import { personColours } from "./messages";
import type { LiveRoom, Person } from "./room";
import { momentNow } from "./spot";

export const colourOf = (person: Pick<Person, "colour">) => personColours[person.colour] ?? personColours[0];
export const initialOf = (name: string) => [...name.trim()][0]?.toUpperCase() ?? "?";

/** A bubble's width on the timeline, with the room kept between two at the same moment so each can be clicked. */
const BUBBLE = 16;
const GAP = 3;

/** The people on the Replay in this round, in the order they came. */
export function inRound(room: LiveRoom, roundNumber: number | undefined): Person[] {
  if (roundNumber === undefined) return [];
  return [...room.people.values()].filter((person) => person.spot?.tab === "Replay" && person.spot.round_number === roundNumber);
}

/** Where each bubble goes on a timeline `width` pixels wide: at its person's moment, moved apart where they crowd. */
export function bubblePlaces(people: Person[], now: number, duration: number, width: number) {
  const moments = people.map((person) => ({
    person,
    x: duration > 0 ? Math.max(0, Math.min(1, momentNow(person.spot!, person.spotAt, now, duration) / duration)) * width : 0,
  })).sort((a, b) => a.x - b.x);
  const spread = spreadOut(moments.map((item) => item.x), moments.map(() => BUBBLE + GAP), width);
  return new Map(moments.map((item, index) => [item.person.id, spread[index].x]));
}
