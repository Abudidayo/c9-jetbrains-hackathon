import { spreadOut } from "../review/roundMarks";
import { personColours } from "./messages";
import type { LiveRoom, Person } from "./room";
import { momentNow } from "./spot";

export const colourOf = (person: Pick<Person, "colour">) => personColours[person.colour] ?? personColours[0];
const firstOf = (word: string) => [...word][0]?.toUpperCase() ?? "";
export const initialOf = (name: string) => firstOf(name.trim()) || "?";

/** The letter on someone's bubble, or two where another person here starts with the same one. */
export function lettersOf(name: string, others: Iterable<string>) {
  const initial = initialOf(name);
  const clash = [...others].some((other) => other !== name && initialOf(other) === initial);
  const words = name.trim().split(/\s+/);
  if (!clash) return initial;
  return words.length > 1 ? initial + firstOf(words.at(-1)!) : initial + ([...words[0]][1]?.toLowerCase() ?? "");
}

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

/** Between a bubble and its tip, and between a tip and the edge of the screen. */
const gap = 8;
export type TipSide = "below" | "above" | "left";

/** Where a tip goes beside its bubble: on the side asked for, on the other one where that has no room, and on screen. */
export function tipPlace(bubble: Pick<DOMRect, "left" | "top" | "right" | "bottom" | "width" | "height">, tip: { width: number; height: number }, side: TipSide,
  view: { left: number; top: number; right: number; bottom: number }) {
  const inside = (at: number, size: number, from: number, to: number) => Math.max(from + gap, Math.min(at, to - size - gap));
  if (side === "left") {
    const left = bubble.left - gap - tip.width;
    return {
      x: left >= view.left + gap ? left : inside(bubble.right + gap, tip.width, view.left, view.right),
      y: inside(bubble.top + (bubble.height - tip.height) / 2, tip.height, view.top, view.bottom),
    };
  }
  const above = bubble.top - gap - tip.height, below = bubble.bottom + gap;
  const roomAbove = above >= view.top + gap, roomBelow = below + tip.height <= view.bottom - gap;
  return {
    x: inside(bubble.left + (bubble.width - tip.width) / 2, tip.width, view.left, view.right),
    y: side === "above" ? (roomAbove || !roomBelow ? above : below) : (roomBelow || !roomAbove ? below : above),
  };
}
