import { describe, expect, it } from "vitest";
import { getMapByName } from "./catalog";
import { rotateNormalized, viewRotation } from "./orientation";
import { mapProjection } from "./projection";

describe("viewRotation", () => {
  it("shows the map picture as it comes from the attacker side and half round from the defender side", () => {
    expect(viewRotation("attacker")).toBe(0);
    expect(viewRotation("defender")).toBe(180);
  });

  it("puts Ascent's spawns where the prototype's board has them", () => {
    const ascent = getMapByName("Ascent")!;
    const spawn = (side: string) => ascent.callouts.find(c => c.superRegion === `${side} Side` && c.region === "Spawn")!;
    // The board shows Ascent's attacker spawn on the right and the defender spawn on the left.
    const attackerView = mapProjection(ascent, "attacker");
    expect(attackerView.project(spawn("Attacker")).x).toBeGreaterThan(700);
    expect(attackerView.project(spawn("Defender")).x).toBeLessThan(300);
    const defenderView = mapProjection(ascent, "defender");
    expect(defenderView.project(spawn("Attacker")).x).toBeLessThan(300);
    expect(defenderView.project(spawn("Defender")).x).toBeGreaterThan(700);
  });
});

describe("rotateNormalized", () => {
  it("leaves a point as it is without a turn and mirrors it through the centre with a half turn", () => {
    const p = { nx: 0.3, ny: 0.8 };
    expect(rotateNormalized(p, 0)).toEqual(p);
    const turned = rotateNormalized(p, 180);
    expect(turned.nx).toBeCloseTo(0.7, 12);
    expect(turned.ny).toBeCloseTo(0.2, 12);
    expect(rotateNormalized(turned, 180)).toEqual({ nx: expect.closeTo(0.3, 12), ny: expect.closeTo(0.8, 12) });
    expect(rotateNormalized({ nx: 0.5, ny: 0.5 }, 180)).toEqual({ nx: 0.5, ny: 0.5 });
  });

  it("brings a point back where it was when the board is read the other way", () => {
    const ascent = getMapByName("Ascent")!;
    const point = { x: 5100, y: -4000 };
    for (const side of ["attacker", "defender"] as const) {
      const { project, unproject } = mapProjection(ascent, side);
      const back = unproject(project(point));
      expect(back.x).toBeCloseTo(point.x, 6);
      expect(back.y).toBeCloseTo(point.y, 6);
    }
  });
});
