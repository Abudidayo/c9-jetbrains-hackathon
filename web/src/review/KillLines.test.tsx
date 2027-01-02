import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";
import { getMapByName } from "../map";
import { AppearanceContext, defaultAppearance } from "../map/appearance";
import type { Appearance } from "../map/appearance";
import { indexRound } from "../map/frame";
import { playerMarkers } from "../map/layout";
import { mapProjection } from "../map/projection";
import { KillLines } from "./KillLines";

type Player = components["schemas"]["PlayerSample"];
type Point = { x: number; y: number };

// An invented round on a map from the game. Wren plays for the coach's team, Moth against it.
const view = mapProjection(getMapByName("Ascent")!, "attacker");
const at = (seconds: number) => `2030-01-01T12:00:${String(seconds).padStart(2, "0")}Z`;
const sample = (seconds: number, name: string, team_id: string, place: Point | null, alive = true): Player => ({
  player_id: name, team_id, name, agent: null, at: at(seconds), previous_event_at: at(seconds),
  position: place && view.unproject(place), alive, weapon: null, abilities: null, missing: {},
});
const kill = (seconds: number, killer_id: string, victim_id: string) =>
  ({ kind: "kill" as const, time_recorded: true, at: at(seconds), killer_id, victim_id });
const wren = { x: 400, y: 300 };
const moth = { x: 700, y: 700 };

function linesWith(icons: Appearance["icons"], seconds: number, players: Player[], ...events: ReturnType<typeof kill>[]) {
  const timeline = { game_id: "invented-test", round_number: 1, roster: [], players, events, missing: {}, alive: [], star_uses: [] };
  const frameAt = indexRound(timeline);
  const start = timestampMicros(at(0));
  // Each player stays on their last recorded place, so they stand where each test puts them until it moves them.
  const movement = "recorded";
  const { container, unmount } = render(<AppearanceContext value={{ ...defaultAppearance, icons, movement }}><svg>
    <KillLines timeline={timeline} frameAt={frameAt} start={start} seconds={seconds} coachTeamId="blue" view={view}
      icons={playerMarkers(frameAt(start + seconds * 1_000_000, movement).players, view.project)} />
  </svg></AppearanceContext>);
  const numbers = (text: string | null) => (text?.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);
  const lines = [...container.querySelectorAll<SVGGElement>("[data-team]")].map(group => {
    // The path runs along its own x axis, turned around the place where the victim died.
    const [x, y, degrees] = numbers(group.getAttribute("transform"));
    const [to, headSize] = numbers(group.querySelector(".review-kill-head")!.getAttribute("transform"));
    // Without room for a line there is only the head. Otherwise the line runs up to the head's tip.
    const line = group.querySelector(".review-kill-line");
    const [from, , end] = line ? numbers(line.getAttribute("d")) : [to, 0, to];
    expect(end).toBe(to);
    const turn = degrees * Math.PI / 180;
    const place = (along: number) => ({ x: x + along * Math.cos(turn), y: y + along * Math.sin(turn) });
    return { team: group.dataset.team, label: group.getAttribute("aria-label"),
      opacity: Number(group.getAttribute("opacity")), from: place(from), to: place(to), headSize };
  });
  unmount();
  return lines;
}

const linesAt = (seconds: number, players: Player[], ...events: ReturnType<typeof kill>[]) =>
  linesWith("medium", seconds, players, ...events);

const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

afterEach(cleanup);

it("draws a kill from where the killer stood to where the player died, for five seconds", () => {
  const players = [
    sample(0, "wren", "blue", { x: 100, y: 300 }), sample(0, "moth", "red", moth),
    // Two places for Wren at the moment of the kill. The map shows the last of them, so the line starts there.
    sample(10, "wren", "blue", { x: 300, y: 300 }), sample(10, "wren", "blue", wren), sample(10, "moth", "red", moth, false),
    sample(12, "wren", "blue", { x: 100, y: 900 }),
  ];
  const shown = (seconds: number) => linesAt(seconds, players, kill(10, "wren", "moth"));
  expect(shown(9.9)).toEqual([]);
  const [line, ...others] = shown(10);
  expect(others).toEqual([]);
  expect(line).toMatchObject({ team: "coach", label: "wren killed moth", opacity: 1, headSize: 1 });
  // It runs from one portrait to the other, 20 and 25 map units from the two places, on the straight line between them.
  expect(apart(wren, line.from)).toBeCloseTo(20);
  expect(apart(line.to, moth)).toBeCloseTo(25);
  expect(apart(line.from, line.to)).toBeCloseTo(apart(wren, moth) - 45);
  // It fades, and stays in place when the killer walks on.
  expect(shown(13)).toEqual([{ ...line, opacity: 0.5 }]);
  expect(shown(14.9)[0].opacity).toBeCloseTo(1 - 4.9 / 6);
  expect(shown(15)).toEqual([]);
  // Also when the numbers can't be written exactly: 16.4 - 11.4 comes out a little below 5.
  expect(linesAt(16.4, players, kill(11.4, "wren", "moth"))).toEqual([]);
  // Going back in time brings it back.
  expect(shown(11)).toHaveLength(1);
});

it("draws a kill whose time, or whose player's name, wasn't recorded", () => {
  const players = [sample(0, "wren", "blue", wren), { ...sample(0, "moth", "red", moth), name: null }];
  const lines = linesAt(10, players, { ...kill(10, "wren", "moth"), time_recorded: false });
  expect(lines).toMatchObject([{ team: "coach", label: "wren killed Unknown player", opacity: 1 }]);
});

it("colours each line by the killer's team, with several at once", () => {
  const fern = { x: 200, y: 600 };
  const players = [sample(0, "wren", "blue", wren), sample(0, "moth", "red", moth), sample(0, "fern", "blue", fern)];
  const lines = linesAt(12, players, kill(10, "moth", "fern"), kill(11, "wren", "moth"), kill(12, "fern", "wren"));
  expect(lines.map(({ team }) => team)).toEqual(["opponent", "coach", "coach"]);
});

it("starts and ends at the edges of the faces, which sit on the players' places, when the players stood close", () => {
  const near = { x: wren.x + 30, y: wren.y + 40 };
  const players = [sample(0, "wren", "blue", wren), sample(0, "reed", "red", near), sample(0, "moth", "red", moth)];
  const [close, far] = linesAt(10, players, kill(10, "reed", "wren"), kill(10, "wren", "moth"));
  expect(close.team).toBe("opponent");
  // 50 units apart, a little more than a face is wide.
  expect(apart(near, close.from)).toBeCloseTo(20);
  expect(apart(close.to, wren)).toBeCloseTo(25);
  // A third player close by doesn't change the line.
  expect(apart(wren, far.from)).toBeCloseTo(20);
  expect(apart(far.to, moth)).toBeCloseTo(25);
});

it("keeps its head clear of the face of the player who died while that face is on the place of death", () => {
  const gap = (from: Point, to: Point, ...others: Player[]) => apart(to, linesAt(11, [
    sample(0, "wren", "blue", from), sample(0, "moth", "red", to), ...others,
  ], kill(10, "wren", "moth"))[0].to);
  expect(gap(wren, moth)).toBeCloseTo(25);
  // At the map's edge the face stays on the place too.
  expect(gap({ x: 480, y: 700 }, { x: 480, y: 1009 })).toBeCloseTo(25);
  // Others standing at Moth's place don't move Moth's face.
  expect(gap(wren, moth, sample(0, "reed", "red", { x: moth.x + 3.2, y: moth.y - 2.4 }))).toBeCloseTo(25);
  // There is no face any more when a later report has no place for Moth.
  expect(gap(wren, moth, sample(11, "moth", "red", null, false))).toBeCloseTo(5);
  // Revived, Moth first stands in the same place and then walks towards Wren. The line still ends where Moth died.
  expect(gap(wren, moth, sample(11, "moth", "red", moth))).toBeCloseTo(25);
  expect(gap(wren, moth, sample(11, "moth", "red", { x: moth.x - 42, y: moth.y - 56 }))).toBeCloseTo(5);
});

it("shows the direction with a larger head when the players stood almost on top of each other", () => {
  const lineOver = (distance: number) => linesAt(10, [
    sample(0, "wren", "blue", wren), sample(0, "moth", "red", { x: wren.x + distance, y: wren.y }),
  ], kill(10, "wren", "moth"))[0];
  // Too close for a line, the head alone lies in the middle.
  for (const distance of [3, 12]) {
    const { to, headSize } = lineOver(distance);
    expect(headSize).toBe(1.8);
    expect(to.x - 7.8 * 1.8 / 2).toBeCloseTo(wren.x + distance / 2);
  }
  // Closer than a face is wide, the faces overlap, so the line runs just off the two places.
  const { from, to, headSize } = lineOver(30);
  expect(headSize).toBe(1);
  expect(from.x).toBeCloseTo(wren.x + 5);
  expect(to.x).toBeCloseTo(wren.x + 30 - 5);
});

it("runs from one portrait to the other in every icon size", () => {
  const players = [sample(0, "wren", "blue", wren), sample(0, "moth", "red", moth)];
  for (const [icons, first, last] of [["small", 14, 19], ["large", 27.2, 32.2]] as const) {
    const [line] = linesWith(icons, 10, players, kill(10, "wren", "moth"));
    expect(apart(wren, line.from)).toBeCloseTo(first);
    expect(apart(line.to, moth)).toBeCloseTo(last);
  }
  // At 52 map units large faces overlap, and medium ones don't.
  const close = [sample(0, "wren", "blue", wren), sample(0, "moth", "red", { x: wren.x + 52, y: wren.y })];
  expect(apart(wren, linesWith("large", 10, close, kill(10, "wren", "moth"))[0].from)).toBeCloseTo(5);
  expect(apart(wren, linesAt(10, close, kill(10, "wren", "moth"))[0].from)).toBeCloseTo(20);
});

it("draws nothing without both places, or when they are the same", () => {
  const players = [sample(0, "wren", "blue", wren), sample(0, "moth", "red", null), sample(0, "reed", "red", wren)];
  expect(linesAt(10, players, kill(10, "wren", "moth"))).toEqual([]);
  expect(linesAt(10, players, kill(10, "moth", "wren"))).toEqual([]);
  expect(linesAt(10, players, kill(10, "wren", "unknown"))).toEqual([]);
  expect(linesAt(10, players, kill(10, "wren", "wren"))).toEqual([]);
  expect(linesAt(10, players, kill(10, "reed", "wren"))).toEqual([]);
});
