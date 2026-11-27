import { describe, expect, it } from "vitest";
import { getMapByName, getOrientation, type MapInfo, type Rotation } from "@/maps";
import { createBoardView, createGeometry, stagePixelsPerGameUnit } from "./boardView";
import { MAP_SIZE, fitScale, fitView, localToScreen, screenToLocal, zoomLimits, zoomView } from "./viewMath";

const ROTATIONS: Rotation[] = [0, 90, 180, 270];
const named = (name: string): MapInfo => {
  const map = getMapByName(name);
  if (!map) throw new Error(`no map ${name}`);
  return map;
};
const maps = ["Ascent", "Bind", "Icebox"].map(named);
const loaded = { image: null, status: "failed" } as const;

describe("map orientations differ (the reason rotation is derived per map)", () => {
  it("Ascent 90, Bind 0, Icebox 270 from the attacker side", () => {
    expect(maps.map((m) => getOrientation(m, "attacker").rotation)).toEqual([90, 0, 270]);
  });
});

describe("geometry", () => {
  it.each(maps.map((m) => [m.name, m] as const))(
    "round-trips game <-> stage <-> screen on %s",
    (_name, map) => {
      for (const rotation of ROTATIONS) {
        const geometry = createGeometry(map, "attacker", rotation, loaded);
        for (const scale of [0.3, 0.8, 2.5]) {
          const view = { scale, offset: { x: 420.5, y: 260.25 }, rotation };
          for (const callout of map.callouts) {
            const stage = geometry.gameToStage(callout);
            const game = geometry.stageToGame(screenToLocal(view, localToScreen(view, stage)));
            expect(game.x).toBeCloseTo(callout.x, 4);
            expect(game.y).toBeCloseTo(callout.y, 4);
            expect(geometry.stageToGame(stage).x).toBeCloseTo(callout.x, 4);
          }
        }
      }
    },
  );

  it("puts the attacker spawn at the bottom of the screen on every map, from the attacker side", () => {
    const viewport = { width: 900, height: 700 };
    for (const map of maps) {
      const { rotation } = getOrientation(map, "attacker");
      const geometry = createGeometry(map, "attacker", rotation, loaded);
      const view = fitView(viewport, rotation);
      const spawn = (label: string) => {
        const callout = map.callouts.find((c) => `${c.superRegion} ${c.region}` === label);
        if (!callout) throw new Error(label);
        return localToScreen(view, geometry.gameToStage(callout));
      };
      const attacker = spawn("Attacker Side Spawn");
      const defender = spawn("Defender Side Spawn");
      expect(attacker.y).toBeGreaterThan(defender.y);
      expect(Math.abs(attacker.x - defender.x)).toBeLessThan(Math.abs(attacker.y - defender.y));
    }
  });

  it("keeps the game point under the cursor after a zoom", () => {
    const map = named("Ascent");
    const geometry = createGeometry(map, "attacker", 90, loaded);
    const viewport = { width: 900, height: 600 };
    const start = fitView(viewport, 90);
    const limits = zoomLimits(fitScale(viewport));
    const cursor = { x: 600, y: 250 };
    const before = geometry.stageToGame(screenToLocal(start, cursor));
    const next = zoomView(start, 1.8, cursor, limits, viewport);
    const after = geometry.stageToGame(screenToLocal(next, cursor));
    expect(after.x).toBeCloseTo(before.x, 4);
    expect(after.y).toBeCloseTo(before.y, 4);
  });

  it("gives labels the counter-rotation", () => {
    const map = named("Ascent");
    expect(createGeometry(map, "attacker", 0, loaded).uprightRotation).toBe(0);
    expect(createGeometry(map, "attacker", 90, loaded).uprightRotation).toBe(-90);
    expect(createGeometry(map, "attacker", 270, loaded).uprightRotation).toBe(-270);
  });
});

describe("zoom-independent sizing", () => {
  it("pxToStage and pxToGame give the length of N screen pixels at the current zoom", () => {
    const map = named("Ascent");
    const geometry = createGeometry(map, "attacker", 0, loaded);
    const half = createBoardView(geometry, 0.5);
    const double = createBoardView(geometry, 2);
    expect(half.pxToStage(10)).toBe(20);
    expect(double.pxToStage(10)).toBe(5);
    // 10 screen px at scale s is 10 / s stage px, and a stage px is 1 / (1024 * multiplier) game units.
    expect(double.pxToGame(10)).toBeCloseTo(5 / stagePixelsPerGameUnit(map), 10);
    // The game length of N px converts back to N screen px.
    const game = double.pxToGame(10);
    const a = double.gameToStage({ x: 0, y: 0 });
    const b = double.gameToStage({ x: game, y: 0 });
    const lengthOnScreen = Math.hypot(b.x - a.x, b.y - a.y) * double.scale;
    expect(lengthOnScreen).toBeCloseTo(10, 3);
  });

  it("uses a 1024 px frame", () => {
    expect(createGeometry(named("Bind"), "attacker", 0, loaded).imageSize).toEqual({
      width: MAP_SIZE,
      height: MAP_SIZE,
    });
  });
});
