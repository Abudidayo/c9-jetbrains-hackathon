import { describe, expect, it } from "vitest";
import { getMapByName } from "../../map";
import { mapProjection } from "../../map/projection";
import {
  brightness, busiestPlaces, compositeAt, falloff, heatAt, heatStyle, leftOutMayHold, leftOutNote, spotOpacity, spotsOf, thinPicture,
} from "./heatDrawing";

// Invented cells, in the 400-unit squares the service counts over.
const cell = (cell_x: number, cell_y: number, count: number) => ({ cell_x, cell_y, count });

describe("spotsOf", () => {
  it("draws each cell at its centre, through the same projection Replay uses", () => {
    const ascent = getMapByName("Ascent")!;
    const view = mapProjection(ascent, "attacker");
    const [spot] = spotsOf([cell(2, -3, 7)], 400, view.project);
    // The centre of cell (2, -3) is game point (1000, -1000).
    expect(spot).toEqual({ ...view.project({ x: 1000, y: -1000 }), count: 7 });
  });
});

describe("falloff", () => {
  it("follows the gradient's stops and is zero at and past the edge", () => {
    expect(falloff(0)).toBe(1);
    expect(falloff(0.4)).toBeCloseTo(0.55);
    expect(falloff(0.75)).toBeCloseTo(0.15);
    expect(falloff(1)).toBe(0);
    expect(falloff(3)).toBe(0);
  });
});

describe("brightness", () => {
  const style = heatStyle.positions;

  it("brings the brightest spot to the asked level", () => {
    const spots = [{ x: 100, y: 100, count: 40 }, { x: 110, y: 100, count: 25 }, { x: 600, y: 600, count: 3 }];
    const k = brightness(spots, 50, style.gamma, 0.9);
    const opacities = spots.map((spot) => spotOpacity(spot.count, style.gamma, k));
    const peak = Math.max(...spots.map((spot) => compositeAt(spot, spots, opacities, 50)));
    expect(peak).toBeCloseTo(0.9, 2);
  });

  it("is zero with nothing to draw", () => {
    expect(brightness([], 50, style.gamma, 0.9)).toBe(0);
  });

  it("draws a thin picture fainter than a full one", () => {
    const spots = [{ x: 100, y: 100, count: 1 }];
    expect(brightness(spots, 50, style.gamma, 0.55)).toBeLessThan(brightness(spots, 50, style.gamma, 0.9));
  });
});

describe("thinPicture", () => {
  it("says plainly when a picture is built from too few rounds", () => {
    expect(thinPicture(2, 120, "moments")).toBe(
      "Built from 2 rounds and 120 moments - too few to read much into. A clear picture needs at least 5 rounds and 30 moments.",
    );
  });

  it("says so when there are enough rounds but few moments, kills or deaths", () => {
    expect(thinPicture(12, 1, "kills")).toBe(
      "Built from 12 rounds and 1 kill - too few to read much into. A clear picture needs at least 5 rounds and 10 kills.",
    );
  });

  it("stays quiet for a picture built from enough", () => {
    expect(thinPicture(5, 30, "moments")).toBeNull();
    expect(thinPicture(5, 10, "deaths")).toBeNull();
  });

  it("leaves a missing or empty layer to the screen's own message", () => {
    expect(thinPicture(0, null, "moments")).toBeNull();
    expect(thinPicture(3, 0, "moments")).toBeNull();
  });
});

describe("busiestPlaces", () => {
  const callouts = [
    { region: "Main", superRegion: "A", x: 0, y: 0 },
    { region: "Market", superRegion: "Mid", x: 4000, y: 4000 },
  ];

  it("names the busiest squares by the nearest place, busiest first", () => {
    const places = busiestPlaces([cell(0, 0, 3), cell(10, 10, 9), cell(1, 0, 5), cell(-5, -5, 1)], 400, callouts, 3);
    expect(places).toEqual([
      { name: "Mid Market", count: 9 },
      { name: "A Main", count: 5 },
      { name: "A Main", count: 3 },
    ]);
  });

  it("has no names without callouts", () => {
    expect(busiestPlaces([cell(0, 0, 3)], 400, [], 3)).toEqual([{ name: null, count: 3 }]);
  });
});

describe("leftOutNote", () => {
  const out = (round_number: number, reason: "no_timeline" | "no_plant" | "side_not_recorded" | "no_barrier_time_positions_only", team_id: string | null = null) =>
    ({ game_id: "g1", round_number, reason, team_id });

  it("names the rounds left out and why, for the team shown", () => {
    const note = leftOutNote([out(4, "no_plant"), out(7, "no_plant"), out(9, "no_timeline"), out(3, "side_not_recorded", "other")], "us", "positions", false);
    expect(note).toBe("Left out: rounds 4 and 7 (no plant), round 9 (no player records).");
  });

  it("explains unusable event times and treats all layers of that round as unknown", () => {
    const excluded = [{ game_id: "g1", round_number: 8, reason: "times_unusable" as const, team_id: null }];
    for (const kind of ["positions", "kills", "deaths"] as const) {
      expect(leftOutNote(excluded, "us", kind, false)).toBe("Left out: round 8 (some event times were missing or out of order).");
      expect(leftOutMayHold(excluded, "us", kind)).toBe(true);
    }
  });

  it("says a round number may belong to any of several games", () => {
    const note = leftOutNote([out(4, "no_plant"), { ...out(4, "no_plant"), game_id: "g2" }], "us", "positions", true);
    expect(note).toBe("Left out: round 4 (no plant), in one or more of the games.");
  });

  it("leaves out the barrier-drop note when kills or deaths are shown, as those rounds still count for them", () => {
    expect(leftOutNote([out(2, "no_barrier_time_positions_only")], "us", "kills", false)).toBeNull();
    expect(leftOutNote([out(2, "no_barrier_time_positions_only")], "us", "positions", false))
      .toBe("Left out: round 2 (the barrier drop was not recorded).");
  });
});

describe("heatAt", () => {
  const ascent = getMapByName("Ascent")!;
  const view = mapProjection(ascent, "attacker");
  const cells = [cell(0, 0, 9), cell(3, 0, 4)];
  const centre = (x: number, y: number) => view.project({ x: (x + 0.5) * 400, y: (y + 0.5) * 400 });
  const side = Math.hypot(view.project({ x: 400, y: 0 }).x - view.project({ x: 0, y: 0 }).x,
    view.project({ x: 400, y: 0 }).y - view.project({ x: 0, y: 0 }).y);

  it("finds the counted square whose spot is under the pointer, not only its centre square", () => {
    // One and a quarter squares from the centre of (0, 0), inside a positions spot of two squares.
    const near = view.project({ x: 200 + 500, y: 200 });
    expect(heatAt(near, cells, 400, view.project, 2 * side)).toEqual(cell(0, 0, 9));
    expect(heatAt(centre(3, 0), cells, 400, view.project, 2 * side)).toEqual(cell(3, 0, 4));
  });

  it("takes the nearest square where two spots overlap", () => {
    const between = view.project({ x: 200 + 1000, y: 200 });
    expect(heatAt(between, cells, 400, view.project, 2 * side)).toEqual(cell(3, 0, 4));
  });

  it("finds nothing outside every spot's drawn reach", () => {
    expect(heatAt(view.project({ x: 200, y: 200 + 900 }), cells, 400, view.project, 2 * side)).toBeNull();
    expect(heatAt(centre(0, 0), [], 400, view.project, 2 * side)).toBeNull();
  });
});
