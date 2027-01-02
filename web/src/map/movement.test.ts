import { expect, it } from "vitest";
import type { components } from "../api/schema";
import { indexRound } from "./frame";
import { RUN_SPEED, TRAIL_SECONDS, TRAIL_SPOTS } from "./movement";

type Player = components["schemas"]["PlayerSample"];

// Invented samples for one player on an invented round clock, in seconds after 12:00:00. Places are in centimetres.
const start = Date.UTC(2030, 0, 1, 12) * 1000;
const at = (seconds: number) => new Date((start + seconds * 1_000_000) / 1000).toISOString();
const micros = (seconds: number) => start + Math.round(seconds * 1_000_000);
const sample = (seconds: number, x: number, y: number, more: Partial<Player> = {}): Player => ({
  player_id: "wren", team_id: "north", name: "Wren", agent: "Sage", weapon: null, abilities: null, missing: {},
  alive: true, at: at(seconds), previous_event_at: seconds ? at(seconds - .01) : null, position: { x, y }, ...more,
});
const round = (...players: Player[]) =>
  indexRound({ game_id: "invented-test", round_number: 1, players, events: [], missing: {}, alive: [], star_uses: [] });
const place = (frame: ReturnType<ReturnType<typeof round>>) => frame.players[0].position!;
const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step);

it("keeps a smoothly moving player on the straight way between the two recorded places", () => {
  const frameAt = round(sample(0, 0, 0), sample(4, 1000, 500), sample(9, 1000, 2500));
  for (const seconds of range(0, 9, .05)) {
    const { x, y } = place(frameAt(micros(seconds)));
    if (seconds <= 4) {
      // On the line from (0, 0) to (1000, 500), never past either end.
      expect(y).toBeCloseTo(x / 2, 6);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1000);
    } else {
      expect(x).toBeCloseTo(1000, 6);
      expect(y).toBeGreaterThanOrEqual(500);
      expect(y).toBeLessThanOrEqual(2500);
    }
  }
  // On each recorded place at its recorded time.
  expect(place(frameAt(micros(4)))).toEqual({ x: 1000, y: 500 });
  expect(place(frameAt(micros(9)))).toEqual({ x: 1000, y: 2500 });
});

it("never moves a player faster than a run when a run gets there in time", () => {
  // 6 metres in 1 second is a run. Speeding up and slowing down must not take the player past running speed.
  const frameAt = round(sample(0, 0, 0), sample(1, 600, 0));
  const step = .001;
  let fastest = 0;
  for (const seconds of range(0, 1 - step, step)) {
    const moved = place(frameAt(micros(seconds + step))).x - place(frameAt(micros(seconds))).x;
    fastest = Math.max(fastest, moved / step);
    expect(moved).toBeGreaterThanOrEqual(0);
  }
  expect(fastest).toBeLessThanOrEqual(RUN_SPEED + 1);
  expect(fastest).toBeGreaterThan(600);
  expect(frameAt(micros(.5)).motion?.get("wren")).toMatchObject({ uncertain: false, speed: RUN_SPEED });
});

// The times the feed gave Wren the same place again. Her samples hold only what changed.
const staying = (still: number[], ...players: Player[]) =>
  indexRound({ game_id: "invented-test", round_number: 1, players, events: [], missing: {}, alive: [], star_uses: [],
    still: still.map(seconds => ({ player_id: "wren", at: at(seconds), there: true, missing: {} })) });

it("keeps a player in place until the last time they were recorded there, then moves them on", () => {
  // Also when something else about them changed meanwhile, or at the same time.
  for (const more of [[], [sample(20, 0, 0, { abilities: [] })], [sample(34, 0, 0, { abilities: [] })]]) {
    const frameAt = staying([20, 34], sample(0, 0, 0), ...more, sample(38, 1000, 0));
    for (const seconds of [0, 10, 20, 33.9, 34]) {
      expect(place(frameAt(micros(seconds)))).toEqual({ x: 0, y: 0 });
      expect(frameAt(micros(seconds)).motion?.get("wren")).toMatchObject({ speed: 0, heading: null, uncertain: false });
    }
    expect(place(frameAt(micros(36))).x).toBeCloseTo(500, 6);
    expect(place(frameAt(micros(38)))).toEqual({ x: 1000, y: 0 });
  }
});

it("takes the same place in a later sample as carried on, not as a player standing still", () => {
  const frameAt = round(sample(0, 0, 0), sample(34, 0, 0, { abilities: [] }), sample(40, 1000, 0));
  expect(place(frameAt(micros(20))).x).toBeCloseTo(500, 6);
});

it("doesn't keep a player in place for an event that didn't record where they were", () => {
  const frameAt = indexRound({ game_id: "invented-test", round_number: 1, players: [sample(0, 0, 0), sample(40, 1000, 0)],
    events: [], missing: {}, alive: [], star_uses: [], still: [{ player_id: "wren", at: at(34), there: null,
      missing: { there: "Not recorded." } }] });
  expect(place(frameAt(micros(20))).x).toBeCloseTo(500, 6);
});

it("counts Recorded spots from the last time a player was recorded there, with one trail place for a long stay", () => {
  const stay = Array.from({ length: 12 }, (_, index) => 2 + index / 10);
  const frameAt = staying(stay, sample(0, 0, 0), sample(.5, 300, 0), sample(1, 600, 0), sample(1.5, 900, 0),
    sample(4, 1200, 0), sample(5, 1500, 0));
  const motion = (seconds: number) => frameAt(micros(seconds), "recorded").motion!.get("wren")!;
  expect(motion(1.9).since).toBeCloseTo(.4, 6);
  expect(motion(3.5).since).toBeCloseTo(.4, 6);
  for (const seconds of [1.9, 3.5]) expect(motion(seconds).trail.map(spot => spot.position.x)).toEqual([0, 300, 600]);
  expect(motion(5).trail.map(spot => spot.position.x)).toEqual([300, 600, 900, 1200]);
  expect(motion(5).trail.map(spot => spot.age)).toEqual([4, 3.5, 1, 0].map(age => expect.closeTo(age, 6)));
});

it("marks a way too long for a run as unknown, and still reaches the next place on time", () => {
  // 20 metres in 1 second: no run gets there, so the map can't say which way the player went.
  const frameAt = round(sample(0, 0, 0), sample(1, 2000, 0), sample(5, 2000, 0, { abilities: [] }));
  const motion = frameAt(micros(.5)).motion?.get("wren");
  expect(motion).toMatchObject({ uncertain: true, speed: 2000 });
  expect(place(frameAt(micros(.5)))).toEqual({ x: 1000, y: 0 });
  expect(place(frameAt(micros(1)))).toEqual({ x: 2000, y: 0 });
  expect(frameAt(micros(1)).motion?.get("wren")?.uncertain).toBe(false);
});

it("keeps the pace through a recorded place on the same way, and stops at a sharp turn", () => {
  const straight = round(sample(0, 0, 0), sample(2, 400, 0), sample(4, 800, 0));
  expect(straight(micros(2)).motion?.get("wren")?.speed).toBeGreaterThan(150);
  const turning = round(sample(0, 0, 0), sample(2, 400, 0), sample(4, 400, 400));
  expect(turning(micros(2)).motion?.get("wren")?.speed).toBe(0);
});

it("turns the facing gradually toward the way of travel and holds it while the player stands", () => {
  // East for 2 seconds, north for 2, then standing for 3.
  const frameAt = round(sample(0, 0, 0), sample(2, 500, 0), sample(4, 500, 500), sample(7, 500, 500, { weapon: "Vandal" }));
  const heading = (seconds: number) => frameAt(micros(seconds)).motion!.get("wren")!.heading;
  expect(heading(0)).toBeNull();
  expect(heading(1)).toBeCloseTo(0, 6);
  // Just after the turn the facing is still on its way round, and it never jumps from one step to the next.
  const turning = heading(2.15)!;
  expect(turning).toBeGreaterThan(.05);
  expect(turning).toBeLessThan(Math.PI / 2 - .3);
  let previous = heading(2)!;
  for (const seconds of range(2.01, 4, .01)) {
    const now = heading(seconds)!;
    expect(Math.abs(now - previous)).toBeLessThan(.1);
    previous = now;
  }
  expect(heading(3.5)).toBeCloseTo(Math.PI / 2, 1);
  // Standing still, the facing holds.
  expect(heading(6.5)).toBeCloseTo(heading(4.2)!, 6);
  expect(frameAt(micros(6.5)).motion?.get("wren")?.speed).toBe(0);
});

it("shows only recorded places in Recorded spots, with a trail of at most the last few that fades out", () => {
  const places = [[0, 0], [300, 0], [600, 0], [900, 0], [1200, 0], [1500, 0]];
  const frameAt = round(...places.map(([x, y], index) => sample(index, x, y)));
  const recorded = places.map(([x, y]) => ({ x, y }));
  for (const seconds of range(0, 5.9, .1)) {
    const frame = frameAt(micros(seconds), "recorded");
    expect(recorded).toContainEqual(place(frame));
    const { trail } = frame.motion!.get("wren")!;
    expect(trail.length).toBeLessThanOrEqual(TRAIL_SPOTS);
    for (const spot of trail) expect(recorded).toContainEqual(spot.position);
  }
  const { trail, since } = frameAt(micros(5.5), "recorded").motion!.get("wren")!;
  expect(since).toBeCloseTo(.5);
  // The last four places before (1500, 0), oldest first, each with the time since the player left it.
  expect(trail.map(spot => spot.position.x)).toEqual([300, 600, 900, 1200]);
  expect(trail.map(spot => spot.age)).toEqual([3.5, 2.5, 1.5, .5].map(age => expect.closeTo(age, 6)));
  expect(frameAt(micros(5 + TRAIL_SECONDS + 1), "recorded").motion!.get("wren")!.trail).toEqual([]);
});

it("draws the whole way so far in Routes, with the time since the last recorded place growing", () => {
  const frameAt = round(...[0, 1, 2, 3, 4, 5].map(index => sample(index * 2, index * 300, 0)));
  const route = (seconds: number) => frameAt(micros(seconds), "routes").motion!.get("wren")!;
  expect(route(11.5).trail.map(spot => spot.position.x)).toEqual([0, 300, 600, 900, 1200]);
  expect(route(30).trail).toHaveLength(5);
  expect(route(10).since).toBe(0);
  expect(route(14).since).toBeCloseTo(4);
  expect(route(20).since).toBeCloseTo(10);
  expect(place(frameAt(micros(11.5), "routes"))).toEqual({ x: 1500, y: 0 });
});

it("gives no age for a place whose time was not recorded, in Recorded spots and Routes", () => {
  // Invented: Replay had to give the third place a time of its own, 0:10, so when Wren got there is not recorded.
  const frameAt = round(sample(0, 0, 0), sample(5, 300, 0), sample(10, 600, 0, { previous_event_at: at(10) }),
    sample(16, 900, 0));
  const motion = (seconds: number, movement: "recorded" | "routes") => frameAt(micros(seconds), movement).motion!.get("wren")!;
  for (const movement of ["recorded", "routes"] as const) {
    expect(motion(14, movement).since).toBeNull();
    expect(motion(16.5, movement).since).toBeCloseTo(.5);
  }
  // Wren left (300, 0) when she reached the place with no recorded time, so how long ago is unknown as well.
  expect(motion(14, "routes").trail.map(spot => spot.age)).toEqual([expect.closeTo(9, 6), null]);
  expect(motion(14, "recorded").trail).toEqual([{ position: { x: 300, y: 0 }, age: null, time: micros(5) }]);
  expect(motion(17, "recorded").trail.map(spot => spot.age)).toEqual([null, expect.closeTo(1, 6)]);
  // It goes once a later place on the trail is too old to show: it is older still.
  expect(motion(16 + TRAIL_SECONDS, "recorded").trail).toEqual([]);
});

it("gives the same still frame for the same moment, however the coach got there", () => {
  const frameAt = round(sample(0, 0, 0), sample(2, 500, 0), sample(4, 500, 500), sample(6, 0, 500));
  for (const movement of ["smooth", "recorded", "routes"] as const) {
    const paused = frameAt(micros(3.3), movement);
    for (const seconds of [5, 0, 3.3, 1]) frameAt(micros(seconds), movement);
    expect(frameAt(micros(3.3), movement)).toEqual(paused);
  }
});
