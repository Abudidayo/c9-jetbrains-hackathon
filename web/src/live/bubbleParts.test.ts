import { expect, it } from "vitest";
import { bubblePlaces, lettersOf, tipPlace } from "./bubbleParts";
import type { LiveSpot } from "./messages";
import type { Person } from "./room";

// Invented people on an invented round of 100 seconds, on a timeline of 1,000 pixels: ten pixels a second.
const at = (id: string, seconds: number, playing = false): Person => ({
  id, name: id, role: "edit", colour: 0, cursor: null, cursorAt: 0, typing: null, sketch: null, spotAt: 0,
  spot: { tab: "Replay", round_number: 1, seconds, playing, speed: 1, evaluation: "closed" } satisfies LiveSpot,
});
const places = (people: Person[], mine: number, following: string | null = null, now = 0) =>
  Object.fromEntries(bubblePlaces(people, now, 100, 1000, mine, following));
/** Half a bubble and half your own handle. */
const clear = 15;

it("puts a bubble at its person's moment, and moves it on while they play", () => {
  expect(places([at("sam", 50)], 200)).toEqual({ sam: 500 });
  expect(places([at("sam", 50, true)], 200, null, 2000)).toEqual({ sam: 520 });
});

it("keeps a bubble beside your own handle, never under it", () => {
  for (const seconds of [19, 19.95, 20, 20.05, 21]) {
    const { sam } = places([at("sam", seconds)], 200);
    expect(Math.abs(sam - 200), `${seconds} seconds`).toBeGreaterThanOrEqual(clear);
  }
  expect(places([at("sam", 19)], 200).sam).toBeLessThan(200);
  expect(places([at("sam", 21)], 200).sam).toBeGreaterThan(200);
});

it("keeps the person you follow on the right of your handle as the two clocks run", () => {
  for (const seconds of [19.8, 20, 20.2]) expect(places([at("sam", seconds)], 200, "sam").sam).toBeGreaterThan(200);
});

it("puts bubbles on the other side where the round starts or ends, and keeps them apart", () => {
  expect(places([at("sam", 100)], 1000).sam).toBeLessThanOrEqual(1000 - clear);
  expect(places([at("sam", 0)], 0).sam).toBeGreaterThanOrEqual(clear);
  expect(places([at("sam", .5)], 8).sam).toBeGreaterThan(8);
  const three = places([at("sam", 20), at("lee", 20), at("kim", 20)], 200);
  const row = [200, ...Object.values(three)].sort((a, b) => a - b);
  for (let index = 1; index < row.length; index++) expect(row[index] - row[index - 1]).toBeGreaterThanOrEqual(clear);
});

it("gives a bubble one letter, and two only where someone else here starts with the same one", () => {
  const here = ["Practice Owner", "Practice Assistant", "Sam", "Sofia", "Lee"];
  expect(here.map((name) => lettersOf(name, here))).toEqual(["PO", "PA", "Sa", "So", "L"]);
  expect(lettersOf("Sam", ["Sam"])).toBe("S");
  expect(lettersOf("S", ["S", "Sofia"])).toBe("S");
  expect(lettersOf("  ", [])).toBe("?");
});

it("keeps a tip on screen and beside its bubble, never over it", () => {
  const view = { left: 0, top: 0, right: 375, bottom: 667 };
  const tip = { width: 140, height: 40 };
  const bubble = (left: number, top: number) => ({ left, top, width: 28, height: 28, right: left + 28, bottom: top + 28 });
  expect(tipPlace(bubble(180, 14), tip, "below", view)).toEqual({ x: 124, y: 50 });
  expect(tipPlace(bubble(330, 14), tip, "below", view)).toEqual({ x: 227, y: 50 });
  expect(tipPlace(bubble(180, 300), tip, "above", view)).toEqual({ x: 124, y: 252 });
  // No room above, or on the left: the other side.
  expect(tipPlace(bubble(180, 14), tip, "above", view).y).toBe(50);
  expect(tipPlace(bubble(100, 300), tip, "left", view)).toEqual({ x: 136, y: 294 });
  expect(tipPlace(bubble(300, 300), tip, "left", view)).toEqual({ x: 152, y: 294 });
});
