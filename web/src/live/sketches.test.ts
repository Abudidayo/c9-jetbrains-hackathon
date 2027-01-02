import { expect, it } from "vitest";
import type { Drawing } from "../review/draw/drawings";
import type { LiveRoom, Person } from "./room";
import { shownDrawings } from "./sketches";

// Invented drawings on round 1 of the Replay, in a game two people have open.
const place = "Replay:1";
const arrow: Drawing = { id: "arrow", kind: "Arrow", colour: "White", size: "Medium", place,
  points: [{ x: 680, y: 370 }, { x: 800, y: 320 }] };
const flag: Drawing = { id: "flag", kind: "Flag", label: "Rotate", colour: "Teal", size: "Medium", place, points: [{ x: 100, y: 100 }] };
const held: Drawing = { ...arrow, points: [{ x: 300, y: 370 }, { x: 420, y: 320 }] };

function room(sketch: Drawing | null, live = true) {
  const person = { sketch: sketch && { drawing: sketch, live, at: 0 } } as Person;
  return { here: { place }, people: new Map([["owner", person]]) } as unknown as LiveRoom;
}

it("takes a drawing someone else is carrying where it shows, not where it was saved", () => {
  expect(shownDrawings(room(held), place, [arrow, flag])).toEqual([held, flag]);
});

it("takes a drawing someone else is still making, and the saved ones as they are with nobody drawing", () => {
  const making = { ...flag, id: "new", label: "Wait" };
  expect(shownDrawings(room(making), place, [arrow])).toEqual([arrow, making]);
  expect(shownDrawings(room(null), place, [arrow])).toEqual([arrow]);
  expect(shownDrawings(null, place, [arrow])).toEqual([arrow]);
  // Someone drawing on another round changes nothing here.
  expect(shownDrawings(room({ ...held, place: "Replay:2" }), place, [arrow])).toEqual([arrow]);
});
