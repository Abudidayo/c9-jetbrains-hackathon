import { describe, expect, it } from "vitest";
import { MAP_SIZE } from "./projection";
import { onFloor, travelCone, type Floor } from "./floor";

// An invented 4 by 4 picture whose floor is only its top-left square, before the map is turned.
const size = 4;
const alpha = new Uint8ClampedArray(size * size);
alpha[0] = 255;
const floor: Floor = { size, alpha };
const quarter = MAP_SIZE / 4;
const topLeft = { x: quarter / 2, y: quarter / 2 };
const topRight = { x: MAP_SIZE - quarter / 2, y: quarter / 2 };

describe("onFloor", () => {
  it("is true only where the picture has floor", () => {
    expect(onFloor(topLeft, floor, 0)).toBe(true);
    expect(onFloor(topRight, floor, 0)).toBe(false);
  });

  it("turns with the map, as the picture is turned", () => {
    // Turned a quarter clockwise, the picture's top-left corner is drawn at the top right.
    expect(onFloor(topRight, floor, 90)).toBe(true);
    expect(onFloor(topLeft, floor, 90)).toBe(false);
    // Turned half round, at the bottom right; turned three quarters, at the bottom left.
    const bottomRight = { x: MAP_SIZE - quarter / 2, y: MAP_SIZE - quarter / 2 };
    const bottomLeft = { x: quarter / 2, y: MAP_SIZE - quarter / 2 };
    expect(onFloor(bottomRight, floor, 180)).toBe(true);
    expect(onFloor(topLeft, floor, 180)).toBe(false);
    expect(onFloor(bottomLeft, floor, 270)).toBe(true);
    expect(onFloor(topRight, floor, 270)).toBe(false);
  });

  it("does not count a faint edge of the picture as floor", () => {
    const faint = new Uint8ClampedArray(size * size);
    faint[0] = 40;
    expect(onFloor(topLeft, { size, alpha: faint }, 0)).toBe(false);
  });

  it("keeps to the map's square when there is no picture to tell the floor", () => {
    expect(onFloor(topRight, null, 0)).toBe(true);
    expect(onFloor({ x: -1, y: 10 }, null, 0)).toBe(false);
    expect(onFloor({ x: 10, y: MAP_SIZE + 1 }, null, 0)).toBe(false);
  });
});

it("spans 103 degrees around travel and stops at the first gap", () => {
  const floor = { size: 512, alpha: new Uint8ClampedArray(512 * 512).fill(255) };
  const rays = () => travelCone({ x: 512, y: 512 }, 0, floor, 0).split(" ").slice(1)
    .map(point => point.split(",").map(Number));
  const angle = ([x, y]: number[]) => Math.atan2(y - 512, x - 512) * 180 / Math.PI;
  const arc = rays();
  expect(angle(arc.at(-1)!) - angle(arc[0])).toBeCloseTo(103, 1);
  // In open space the next step would leave the map, even on a long diagonal.
  expect(arc[20]).toEqual([1022, 512]);
  const diagonal = travelCone({ x: 10, y: 10 }, Math.PI / 4, floor, 0).split(" ")[21].split(",").map(Number);
  expect(diagonal[0]).toBeGreaterThan(MAP_SIZE - 2);
  expect(diagonal[1]).toBeGreaterThan(MAP_SIZE - 2);
  floor.alpha[256 * 512 + 460] = 0;
  expect(rays()[20]).toEqual([918, 512]);
  floor.alpha[256 * 512 + 260] = 0;
  expect(rays()[20]).toEqual([518, 512]);
});
