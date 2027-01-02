import { describe, expect, it } from "vitest";
import { withCalloutFixes } from "./calloutFixes";
import { calloutDisplayName } from "./callouts";
import { gameToNormalized } from "./coordinates";
import { getOrientation, rotateNormalized, turnedBack } from "./orientation";
import type { Rotation, Side } from "./orientation";
import { mapProjection } from "./projection";
import type { MapInfo } from "./types";
import snapshot from "./data/map-metadata.json";

const maps = withCalloutFixes(snapshot.maps);

function spawn(map: MapInfo, name: string) {
  const callout = map.callouts.find((c) => calloutDisplayName(c) === name);
  if (!callout) throw new Error(`${map.name} has no ${name}`);
  return gameToNormalized(map, callout);
}

/** Where a side's spawn ends up on screen when the image is turned for the given view. */
function viewed(map: MapInfo, side: Side, spawnName: string) {
  return rotateNormalized(spawn(map, spawnName), getOrientation(map, side).rotation);
}

const mapNamed = (name: string) => {
  const map = maps.find((m) => m.name === name);
  if (!map) throw new Error(`${name} missing`);
  return map;
};

describe("getOrientation", () => {
  for (const map of maps) {
    it(`${map.name}: both views put the spawns top and bottom, the viewer's at the bottom`, () => {
      expect(getOrientation(map, "attacker").derivedFromSpawns).toBe(true);
      for (const side of ["attacker", "defender"] as const) {
        const mine = viewed(map, side, side === "attacker" ? "Attacker Side Spawn" : "Defender Side Spawn");
        const theirs = viewed(map, side, side === "attacker" ? "Defender Side Spawn" : "Attacker Side Spawn");
        expect(mine.ny, `${side} view, own spawn`).toBeGreaterThan(0.5);
        expect(theirs.ny, `${side} view, other spawn`).toBeLessThan(0.5);
        // Never left and right: the spawns are further apart up and down than across.
        expect(Math.abs(mine.ny - theirs.ny), `${side} view`).toBeGreaterThanOrEqual(Math.abs(mine.nx - theirs.nx));
      }
    });

    it(`${map.name}: the defender view is the attacker view turned by 180`, () => {
      const a = getOrientation(map, "attacker").rotation;
      const d = getOrientation(map, "defender").rotation;
      expect((a + 180) % 360).toBe(d);
    });
  }

  it("matches what the minimaps show: Ascent has attackers on the right, Bind at the bottom, Icebox on the left", () => {
    const rotationOf = (name: string): Rotation => getOrientation(mapNamed(name), "attacker").rotation;
    expect(rotationOf("Ascent")).toBe(90);
    expect(rotationOf("Bind")).toBe(0);
    expect(rotationOf("Icebox")).toBe(270);
  });

  it("shows the image as it comes and says so when a spawn callout is missing", () => {
    const ascent = mapNamed("Ascent");
    const noDefender: MapInfo = {
      ...ascent,
      callouts: ascent.callouts.filter((c) => calloutDisplayName(c) !== "Defender Side Spawn"),
    };
    const none: MapInfo = { ...ascent, callouts: [] };
    for (const side of ["attacker", "defender"] as const) {
      expect(getOrientation(noDefender, side)).toEqual({ rotation: 0, derivedFromSpawns: false });
      expect(getOrientation(none, side)).toEqual({ rotation: 0, derivedFromSpawns: false });
    }
  });

  it("shows the image as it comes and says so when both spawns sit on the same spot", () => {
    const stacked: MapInfo = {
      ...mapNamed("Ascent"),
      callouts: [
        { region: "Spawn", superRegion: "Attacker Side", x: 1, y: 1 },
        { region: "Spawn", superRegion: "Defender Side", x: 1, y: 1 },
      ],
    };
    expect(getOrientation(stacked, "attacker")).toEqual({ rotation: 0, derivedFromSpawns: false });
  });
});

describe("rotateNormalized", () => {
  it("turns the four corners clockwise", () => {
    const topLeft = { nx: 0, ny: 0 };
    expect(rotateNormalized(topLeft, 0)).toEqual({ nx: 0, ny: 0 });
    expect(rotateNormalized(topLeft, 90)).toEqual({ nx: 1, ny: 0 }); // top left goes to top right
    expect(rotateNormalized(topLeft, 180)).toEqual({ nx: 1, ny: 1 });
    expect(rotateNormalized(topLeft, 270)).toEqual({ nx: 0, ny: 1 });
  });

  it("four quarter turns are the identity, each turn is undone by turning back, and the centre never moves", () => {
    const p = { nx: 0.3, ny: 0.8 };
    let q = p;
    for (let i = 0; i < 4; i++) q = rotateNormalized(q, 90);
    expect(q.nx).toBeCloseTo(p.nx, 12);
    expect(q.ny).toBeCloseTo(p.ny, 12);
    for (const r of [0, 90, 180, 270] as const) {
      expect(rotateNormalized({ nx: 0.5, ny: 0.5 }, r)).toEqual({ nx: 0.5, ny: 0.5 });
      const back = rotateNormalized(rotateNormalized(p, r), turnedBack(r));
      expect(back.nx).toBeCloseTo(p.nx, 12);
      expect(back.ny).toBeCloseTo(p.ny, 12);
    }
  });

  it("brings a point back to the same game spot on every map, from either side", () => {
    const point = { x: 1234, y: -2345 };
    for (const map of maps) {
      for (const side of ["attacker", "defender"] as const) {
        const { project, unproject } = mapProjection(map, side);
        const back = unproject(project(point));
        expect(back.x, `${map.name}, ${side}`).toBeCloseTo(point.x, 6);
        expect(back.y, `${map.name}, ${side}`).toBeCloseTo(point.y, 6);
      }
    }
  });
});
