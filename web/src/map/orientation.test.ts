import { describe, expect, it } from "vitest";
import { calloutDisplayName } from "./callouts";
import { gameToNormalized } from "./coordinates";
import { getOrientation, rotateNormalized } from "./orientation";
import type { Rotation, Side } from "./orientation";
import type { MapInfo } from "./types";
import snapshot from "./data/map-metadata.json";

function spawn(map: MapInfo, name: string) {
  const callout = map.callouts.find((c) => calloutDisplayName(c) === name);
  if (!callout) throw new Error(`${map.name} has no ${name}`);
  return gameToNormalized(map, callout);
}

/** Where a side's spawn ends up on screen when the image is turned for the given view. */
function viewed(map: MapInfo, side: Side, spawnName: string) {
  return rotateNormalized(spawn(map, spawnName), getOrientation(map, side).rotation);
}

describe("getOrientation", () => {
  for (const map of snapshot.maps) {
    const hasBoth =
      map.callouts.some((c) => calloutDisplayName(c) === "Attacker Side Spawn") &&
      map.callouts.some((c) => calloutDisplayName(c) === "Defender Side Spawn");

    it(`${map.name}: both views put the viewer's spawn at the bottom and the other side's at the top`, () => {
      if (!hasBoth) return;
      const attackerView = {
        mine: viewed(map, "attacker", "Attacker Side Spawn"),
        theirs: viewed(map, "attacker", "Defender Side Spawn"),
      };
      expect(attackerView.mine.ny, "attacker spawn, attacker view").toBeGreaterThan(0.5);
      expect(attackerView.theirs.ny, "defender spawn, attacker view").toBeLessThan(0.5);
      const defenderView = {
        mine: viewed(map, "defender", "Defender Side Spawn"),
        theirs: viewed(map, "defender", "Attacker Side Spawn"),
      };
      expect(defenderView.mine.ny, "defender spawn, defender view").toBeGreaterThan(0.5);
      expect(defenderView.theirs.ny, "attacker spawn, defender view").toBeLessThan(0.5);
      expect(getOrientation(map, "attacker").derivedFromSpawns).toBe(true);
    });

    it(`${map.name}: the defender view is the attacker view turned by 180`, () => {
      const a = getOrientation(map, "attacker").rotation;
      const d = getOrientation(map, "defender").rotation;
      expect((a + 180) % 360).toBe(d);
    });
  }

  it("matches what the minimaps show: Ascent has attackers on the right, Bind at the bottom, Icebox on the left", () => {
    const rotationOf = (name: string): Rotation => {
      const map = snapshot.maps.find((m) => m.name === name);
      if (!map) throw new Error(name);
      return getOrientation(map, "attacker").rotation;
    };
    expect(rotationOf("Ascent")).toBe(90);
    expect(rotationOf("Bind")).toBe(0);
    expect(rotationOf("Icebox")).toBe(270);
  });

  it("returns 0 and flags it when a spawn callout is missing", () => {
    const ascent = snapshot.maps.find((map) => map.name === "Ascent");
    if (!ascent) throw new Error("Ascent missing");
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

  it("returns 0 and flags it when both spawns sit on the same spot", () => {
    const ascent = snapshot.maps.find((map) => map.name === "Ascent");
    if (!ascent) throw new Error("Ascent missing");
    const stacked: MapInfo = {
      ...ascent,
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

  it("four quarter turns are the identity and the centre never moves", () => {
    const p = { nx: 0.3, ny: 0.8 };
    let q = p;
    for (let i = 0; i < 4; i++) q = rotateNormalized(q, 90);
    expect(q.nx).toBeCloseTo(p.nx, 12);
    expect(q.ny).toBeCloseTo(p.ny, 12);
    for (const r of [0, 90, 180, 270] as const)
      expect(rotateNormalized({ nx: 0.5, ny: 0.5 }, r)).toEqual({ nx: 0.5, ny: 0.5 });
  });
});
