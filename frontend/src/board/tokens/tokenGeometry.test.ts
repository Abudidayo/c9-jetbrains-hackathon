import { describe, expect, it } from "vitest";
import type { Token } from "@/contract/board-doc";
import { getMapByName } from "@/maps";
import { createGeometry, stagePixelsPerGameUnit } from "@/board/stage/boardView";
import { createToken } from "./placement";
import {
  angleBetween,
  areaGeometry,
  gameAngleForScreenDirection,
  handleOffset,
  normalizeDegrees,
  screenDirection,
  snapDegrees,
  storedRotation,
} from "./tokenGeometry";

const map = getMapByName("Ascent")!;
const geometry = (rotation: 0 | 90 | 180 | 270) =>
  createGeometry(map, "attacker", rotation, { image: null, status: "failed" });
const origin = { x: 1000, y: 2000 };

const wall = (rotation_deg: number): Token => ({
  ...createToken({ token_type: "ability", agent: "Sage", slot: "Grenade" }, "attack", origin),
  rotation_deg,
});

describe("rotation math", () => {
  it("wraps, rounds and snaps", () => {
    expect(normalizeDegrees(-30)).toBe(330);
    expect(normalizeDegrees(725)).toBe(5);
    expect(storedRotation(359.96)).toBe(0);
    expect(storedRotation(10.04)).toBe(10);
    expect(snapDegrees(22)).toBe(15);
    expect(snapDegrees(23)).toBe(30);
    expect(snapDegrees(358)).toBe(0);
  });

  it("measures the angle in game space", () => {
    expect(angleBetween(origin, { x: 1100, y: 2000 })).toBeCloseTo(0);
    expect(angleBetween(origin, { x: 1000, y: 2100 })).toBeCloseTo(90);
    expect(angleBetween(origin, { x: 900, y: 2000 })).toBeCloseTo(180);
  });

  it("points at the same map feature from either side: the stored angle does not change, the screen direction flips", () => {
    const attack = geometry(90);
    const defense = geometry(270);
    const target = { x: 1500, y: 2400 };
    // The same pointer position (a map point) gives the same stored angle whichever way the map is drawn.
    const angle = angleBetween(origin, target);
    for (const g of [attack, defense]) {
      expect(angleBetween(origin, g.stageToGame(g.gameToStage(target)))).toBeCloseTo(angle, 6);
    }
    const a = screenDirection(attack, origin, angle, 90);
    const d = screenDirection(defense, origin, angle, 270);
    expect(d.x).toBeCloseTo(-a.x, 6);
    expect(d.y).toBeCloseTo(-a.y, 6);
    // And the handle sits opposite on screen.
    const token = wall(angle);
    const ha = handleOffset(attack, token, 90);
    const hd = handleOffset(defense, token, 270);
    expect(hd.x).toBeCloseTo(-ha.x, 6);
    expect(hd.y).toBeCloseTo(-ha.y, 6);
  });

  it("turns a screen direction into a game angle and back", () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const g = geometry(rotation);
      const up = { x: 0, y: -1 };
      const angle = gameAngleForScreenDirection(g, origin, up, rotation);
      const back = screenDirection(g, origin, angle, rotation);
      expect(back.x).toBeCloseTo(0, 6);
      expect(back.y).toBeCloseTo(-1, 6);
    }
  });
});

describe("area geometry", () => {
  const perGame = stagePixelsPerGameUnit(map);

  it("draws a wall centred on the token, with its table length, in map pixels", () => {
    const g = geometry(90);
    const area = areaGeometry(wall(30), g, perGame);
    if (area?.kind !== "line") throw new Error("expected a line");
    const centre = g.gameToStage(origin);
    expect((area.from.x + area.to.x) / 2).toBeCloseTo(centre.x, 4);
    expect((area.from.y + area.to.y) / 2).toBeCloseTo(centre.y, 4);
    expect(Math.hypot(area.to.x - area.from.x, area.to.y - area.from.y)).toBeCloseTo(600 * perGame, 3);
  });

  it("scales a circle with the map and gives agent tokens no area", () => {
    const smoke = createToken({ token_type: "ability", agent: "Omen", slot: "Ability2" }, "defense", origin);
    const area = areaGeometry(smoke, geometry(0), perGame);
    expect(area).toMatchObject({ kind: "circle", radius: 410 * perGame });
    const agent = createToken({ token_type: "agent", agent: "Omen" }, "defense", origin);
    expect(areaGeometry(agent, geometry(0), perGame)).toBeNull();
  });

  it("starts a cone at the token and opens along the direction", () => {
    const flash = createToken({ token_type: "ability", agent: "Breach", slot: "Ability1" }, "attack", origin);
    const g = geometry(0);
    const area = areaGeometry({ ...flash, rotation_deg: 0 }, g, perGame);
    if (area?.kind !== "cone") throw new Error("expected a cone");
    expect(area.polygon[0]).toEqual(g.gameToStage(origin));
    expect(area.polygon.length).toBeGreaterThan(5);
  });
});
