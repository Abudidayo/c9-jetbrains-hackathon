import { expect, it } from "vitest";
import { cardPlace } from "./faceCard";

// An invented map 800 by 600 pixels, a face 40 pixels wide and a card 150 by 80.
const bounds = { left: 100, top: 50, right: 900, bottom: 650 };
const card = { width: 150, height: 80 };
const faceAt = (x: number, y: number) => ({ left: x - 20, top: y - 20, right: x + 20, bottom: y + 20 });

const overlaps = (a: typeof bounds, b: typeof bounds) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function check(x: number, y: number) {
  const face = faceAt(x, y);
  const place = cardPlace(face, card, bounds);
  const box = { left: place.left, top: place.top, right: place.left + card.width, bottom: place.top + card.height };
  // Inside the map, and never over the face.
  expect(box.left).toBeGreaterThanOrEqual(bounds.left);
  expect(box.top).toBeGreaterThanOrEqual(bounds.top);
  expect(box.right).toBeLessThanOrEqual(bounds.right);
  expect(box.bottom).toBeLessThanOrEqual(bounds.bottom);
  expect(overlaps(box, face)).toBe(false);
  return place;
}

it("puts the card just right of the face, level with it", () => {
  expect(check(500, 350)).toEqual({ side: "right", left: 528, top: 310 });
});

it("flips to the left near the right edge", () => {
  expect(check(880, 350)).toEqual({ side: "left", left: 702, top: 310 });
});

it("keeps the card inside the map near the top and bottom, still beside the face", () => {
  expect(check(500, 60)).toEqual({ side: "right", left: 528, top: 50 });
  expect(check(500, 640)).toEqual({ side: "right", left: 528, top: 570 });
});

it("stays inside the map near the left edge and in every corner", () => {
  for (const [x, y] of [[110, 350], [110, 60], [110, 640], [890, 60], [890, 640]]) check(x, y);
});

it("goes below or above the face on a map too narrow for the card beside it", () => {
  const narrow = { left: 0, top: 0, right: 200, bottom: 600 };
  expect(cardPlace(faceAt(100, 100), card, narrow)).toEqual({ side: "below", left: 25, top: 128 });
  expect(cardPlace(faceAt(100, 550), card, narrow)).toEqual({ side: "above", left: 25, top: 442 });
});

it("still stays inside a map too small for it anywhere", () => {
  const tiny = { left: 0, top: 0, right: 120, bottom: 90 };
  const place = cardPlace(faceAt(60, 45), card, tiny);
  expect(place.left).toBe(0);
  expect(place.top).toBeGreaterThanOrEqual(0);
});
