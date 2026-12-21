import { describe, expect, it } from "vitest";
import { MAP_SIZE } from "./projection";
import { onFloor, sightCone, travelCone, type Floor } from "./floor";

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

describe("sightCone", () => {
  const open = () => ({ size: 512, alpha: new Uint8ClampedArray(512 * 512).fill(255) });
  const ends = (cone: string) => cone.split(" ").slice(1).map(point => point.split(",").map(Number));
  const angle = ([x, y]: number[]) => Math.atan2(y - 512, x - 512) * 180 / Math.PI;

  it("spans the width asked for", () => {
    const arc = ends(sightCone({ origin: { x: 512, y: 512 }, angle: -Math.PI / 2, width: 30, floor: open(), rotation: 0, rays: 20 }));
    expect(arc).toHaveLength(21);
    expect(angle(arc.at(-1)!) - angle(arc[0])).toBeCloseTo(30, 1);
  });

  it("stops each ray at a wall, so a doorway lets the cone through and the wall beside it does not", () => {
    const floor = open();
    // An invented wall across the picture at row 200, with a doorway in it from column 250 to 262.
    for (let column = 0; column < 512; column++) if (column < 250 || column > 262) floor.alpha[200 * 512 + column] = 0;
    const arc = ends(sightCone({ origin: { x: 512, y: 512 }, angle: -Math.PI / 2, width: 60, floor, rotation: 0 }));
    const straight = arc[20];
    expect(straight[1]).toBeLessThan(10);
    for (const ray of [arc[0], arc.at(-1)!]) expect(ray[1]).toBeGreaterThanOrEqual(400);
  });

  it("shows no sight when the origin is just outside the floor and the first step is inside", () => {
    const floor = open();
    floor.alpha.fill(0, 0, 256 * floor.size);
    expect(sightCone({ origin: { x: 512, y: 511 }, angle: Math.PI / 2, width: 30, floor, rotation: 0 })).toBe("");
  });

  it("goes no further than its reach, and keeps to the map without a floor to read", () => {
    const arc = ends(sightCone({ origin: { x: 512, y: 512 }, angle: 0, width: 10, floor: null, rotation: 0, reach: 100 }));
    for (const end of arc) expect(Math.hypot(end[0] - 512, end[1] - 512)).toBeLessThanOrEqual(100.01);
    expect(Math.hypot(arc[20][0] - 512, arc[20][1] - 512)).toBeGreaterThan(97);
    const edge = ends(sightCone({ origin: { x: 1000, y: 512 }, angle: 0, width: 10, floor: null, rotation: 0, reach: 100 }));
    for (const end of edge) expect(end[0]).toBeLessThanOrEqual(MAP_SIZE);
  });
});
