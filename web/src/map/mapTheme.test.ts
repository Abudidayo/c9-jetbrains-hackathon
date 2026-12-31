import { expect, it } from "vitest";
import { abilityColour, abilityColours, abilityKeyLetter, mapColours, paintMapPixels, toxicColours } from "./mapTheme";

const hex = (colour: string) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));

/** A square picture `size` pixels a side, every pixel `colour`, with a clear border one pixel wide. */
function picture(size: number, colour: [number, number, number], clearBorder = true) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const edge = x === 0 || y === 0 || x === size - 1 || y === size - 1;
      rgba.set([...colour, clearBorder && edge ? 0 : 255], (y * size + x) * 4);
    }
  }
  return rgba;
}
const pixel = (rgba: Uint8ClampedArray, size: number, x: number, y: number) => [...rgba.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];

it("paints the floor, walls, raised details and sites of the game's minimap in the clean colours", () => {
  const size = 9;
  const middle = (colour: [number, number, number]) => pixel(paintMapPixels(picture(size, colour), size), size, 4, 4);
  expect(middle([90, 90, 90])).toEqual([...hex(mapColours.floor), 255]);
  expect(middle([240, 240, 240])).toEqual([...hex(mapColours.wall), 255]);
  expect(middle([180, 180, 180])).toEqual([...hex(mapColours.detail), 255]);
  // A warm pixel is a site: the floor with a little bone in it.
  const site = middle([150, 140, 100]);
  expect(site.slice(0, 3).every((value, index) => value > hex(mapColours.floor)[index])).toBe(true);
  expect(site[3]).toBe(255);
});

it("draws the floor's edge beside clear pixels and leaves what is not floor clear", () => {
  const size = 9;
  const painted = paintMapPixels(picture(size, [90, 90, 90]), size);
  expect(pixel(painted, size, 0, 4)).toEqual([0, 0, 0, 0]);
  expect(pixel(painted, size, 1, 4)).toEqual([...hex(mapColours.edge), 255]);
  expect(pixel(painted, size, 2, 4)).toEqual([...hex(mapColours.edge), 255]);
  expect(pixel(painted, size, 3, 4)).toEqual([...hex(mapColours.floor), 255]);
});

it("gives each ability key its own colour, never a team's, and names its key", () => {
  expect(["Grenade", "Ability1", "Ability2", "Ultimate"].map(abilityKeyLetter)).toEqual(["C", "Q", "E", "X"]);
  expect(abilityKeyLetter("Passive")).toBeUndefined();
  const colours = Object.values(abilityColours);
  expect(new Set(colours).size).toBe(4);
  expect(colours).not.toContain("#33d2b4");
  expect(colours).not.toContain("#f4686c");
  expect(abilityColour("Passive")).toBe(mapColours.label);
  expect(abilityColour(undefined)).toBe(mapColours.label);
  expect(Object.values(toxicColours)).toHaveLength(3);
});
