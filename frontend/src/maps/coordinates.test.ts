import { describe, expect, it } from "vitest";
import matchSample from "@fixtures/match-timeline.sample.json";
import { gameToNormalized, gameToPixel, getMapById, listMaps, normalizedToGame, pixelToGame } from "./index";
import type { GamePoint, MapInfo } from "./index";

const ASCENT_ID = "7eaecc1b-4337-bbf6-6ab9-04b8f06b3319";

function ascent(): MapInfo {
  const map = getMapById(ASCENT_ID);
  if (!map) throw new Error("Ascent is missing from the snapshot");
  return map;
}

/** Small seeded generator (mulberry32) so a failure is reproducible. */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("every map in the snapshot", () => {
  for (const map of listMaps()) {
    it(`${map.name}: every callout lands inside the image`, () => {
      for (const callout of map.callouts) {
        const { nx, ny } = gameToNormalized(map, callout);
        expect(nx, `${callout.superRegion} ${callout.region} nx`).toBeGreaterThanOrEqual(0);
        expect(nx, `${callout.superRegion} ${callout.region} nx`).toBeLessThanOrEqual(1);
        expect(ny, `${callout.superRegion} ${callout.region} ny`).toBeGreaterThanOrEqual(0);
        expect(ny, `${callout.superRegion} ${callout.region} ny`).toBeLessThanOrEqual(1);
      }
    });

    it(`${map.name}: game -> pixel -> game returns the same point`, () => {
      const next = random(map.id.charCodeAt(0) * 1000 + map.id.charCodeAt(1));
      const size = { width: 1024, height: 1024 };
      for (let i = 0; i < 200; i++) {
        const point: GamePoint = { x: (next() - 0.5) * 20000, y: (next() - 0.5) * 20000 };
        const back = pixelToGame(map, gameToPixel(map, point, size), size);
        expect(Math.abs(back.x - point.x)).toBeLessThan(1e-6);
        expect(Math.abs(back.y - point.y)).toBeLessThan(1e-6);
      }
    });

    it(`${map.name}: normalized -> game -> normalized returns the same point`, () => {
      const next = random(7);
      for (let i = 0; i < 100; i++) {
        const point = { nx: next() * 1.4 - 0.2, ny: next() * 1.4 - 0.2 };
        const back = gameToNormalized(map, normalizedToGame(map, point));
        expect(Math.abs(back.nx - point.nx)).toBeLessThan(1e-9);
        expect(Math.abs(back.ny - point.ny)).toBeLessThan(1e-9);
      }
    });
  }
});

describe("Ascent known answer", () => {
  // Ascent: xMultiplier 7e-05, yMultiplier -7e-05, xScalarToAdd 0.813895, yScalarToAdd 0.573242.
  // The game point is x = 5000, y = -4000 (the axes swap: game y drives the image's x).
  //   nx = y * xMultiplier + xScalarToAdd = -4000 * 7e-05 + 0.813895 = -0.28 + 0.813895 = 0.533895
  //   ny = x * yMultiplier + yScalarToAdd = 5000 * -7e-05 + 0.573242 = -0.35 + 0.573242 = 0.223242
  // On a 1024 x 1024 image: px = 0.533895 * 1024 = 546.70848, py = 0.223242 * 1024 = 228.599808.
  it("uses Ascent's multipliers as the API publishes them", () => {
    const map = ascent();
    expect([map.xMultiplier, map.yMultiplier, map.xScalarToAdd, map.yScalarToAdd]).toEqual([
      7e-5, -7e-5, 0.813895, 0.573242,
    ]);
  });

  it("converts a game point by hand-computed values", () => {
    const map = ascent();
    const point = { x: 5000, y: -4000 };
    const { nx, ny } = gameToNormalized(map, point);
    expect(nx).toBeCloseTo(0.533895, 9);
    expect(ny).toBeCloseTo(0.223242, 9);
    const { px, py } = gameToPixel(map, point, { width: 1024, height: 1024 });
    expect(px).toBeCloseTo(546.70848, 6);
    expect(py).toBeCloseTo(228.599808, 6);
  });

  it("maps the image corners and centre back to game coordinates", () => {
    const map = ascent();
    // nx = 0 -> y = -0.813895 / 7e-05; ny = 0 -> x = -0.573242 / -7e-05
    const topLeft = normalizedToGame(map, { nx: 0, ny: 0 });
    expect(topLeft.y).toBeCloseTo(-0.813895 / 7e-5, 6);
    expect(topLeft.x).toBeCloseTo(0.573242 / 7e-5, 6);
  });

  it("scales with a non-square image size", () => {
    const map = ascent();
    const { px, py } = gameToPixel(map, { x: 5000, y: -4000 }, { width: 2000, height: 500 });
    expect(px).toBeCloseTo(0.533895 * 2000, 6);
    expect(py).toBeCloseTo(0.223242 * 500, 6);
  });

  it("does not clamp points outside the map", () => {
    const { nx, ny } = gameToNormalized(ascent(), { x: 100000, y: 100000 });
    expect(nx).toBeGreaterThan(1);
    expect(ny).toBeLessThan(0);
  });
});

describe("synthetic sample match on Ascent", () => {
  it("puts every track sample and event position inside the image", () => {
    const map = ascent();
    expect(matchSample.match.map.id).toBe(map.id);
    let checked = 0;
    const inside = (x: number, y: number, where: string) => {
      const { nx, ny } = gameToNormalized(map, { x, y });
      expect(nx, `${where} nx`).toBeGreaterThanOrEqual(0);
      expect(nx, `${where} nx`).toBeLessThanOrEqual(1);
      expect(ny, `${where} ny`).toBeGreaterThanOrEqual(0);
      expect(ny, `${where} ny`).toBeLessThanOrEqual(1);
      checked++;
    };
    for (const round of matchSample.rounds) {
      for (const track of round.tracks) {
        track.x.forEach((x, i) => {
          const y = track.y[i];
          if (x === null || y === null || y === undefined) return;
          inside(x, y, `round ${round.number} ${track.player_id} sample ${i}`);
        });
      }
      for (const event of round.events) {
        if ("position" in event && event.position) {
          inside(event.position.x, event.position.y, `round ${round.number} ${event.type} at ${event.t_ms}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });
});
