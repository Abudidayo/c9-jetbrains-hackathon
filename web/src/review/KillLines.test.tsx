import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";
import { getMapByName } from "../map";
import { AppearanceContext, defaultAppearance, iconScale } from "../map/appearance";
import type { Appearance } from "../map/appearance";
import { indexRound } from "../map/frame";
import { playerMarkers, PORTRAIT_SIZE } from "../map/layout";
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
  const timeline = { game_id: "invented-test", round_number: 1, roster: [], players, events, missing: {}, alive: [] };
  const frameAt = indexRound(timeline);
  const start = timestampMicros(at(0));
  // Each player stays on their last recorded place, so they stand where each test puts them until it moves them.
  const movement = "recorded";
  const { container, unmount } = render(<AppearanceContext value={{ ...defaultAppearance, icons, movement }}><svg>
    <KillLines timeline={timeline} frameAt={frameAt} start={start} seconds={seconds} coachTeamId="blue" view={view}
      icons={playerMarkers(frameAt(start + seconds * 1_000_000, movement).players, view.project,
        PORTRAIT_SIZE * iconScale[icons])} />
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

it("joins the two places when the players stood so close that their portraits move aside", () => {
  const near = { x: wren.x + 24, y: wren.y + 32 };
  const players = [sample(0, "wren", "blue", wren), sample(0, "reed", "red", near), sample(0, "moth", "red", moth)];
  const [close, far] = linesAt(10, players, kill(10, "reed", "wren"), kill(10, "wren", "moth"));
  expect(close.team).toBe("opponent");
  expect(apart(near, close.from)).toBeCloseTo(5);
  // Wren's portrait moves only 8 units aside, to keep 56 between the two 40 apart, so it still covers Wren's place. The
  // head stops at its edge, 25 units from its middle.
  expect(apart(close.to, wren)).toBeCloseTo(25 - 8);
  // The portrait of a killer that moved aside for someone else doesn't change the line.
  expect(apart(wren, far.from)).toBeCloseTo(20);
  expect(apart(far.to, moth)).toBeCloseTo(25);
});

it("keeps its head clear of the portrait of the player who died, wherever the map shows that", () => {
  // Wren kills Moth from 40 map units away and walks off a second later. Moth's portrait, 8 units aside until then, goes
  // back to its place.
  const near = { x: wren.x + 40, y: wren.y };
  const close = [
    sample(0, "wren", "blue", wren), sample(0, "moth", "red", near), sample(11, "wren", "blue", { x: 100, y: 300 }),
  ];
  expect(linesAt(10, close, kill(10, "wren", "moth"))[0].to.x).toBeCloseTo(near.x - 25 + 8);
  const [later] = linesAt(11, close, kill(10, "wren", "moth"));
  expect(later.from.x).toBeCloseTo(wren.x + 5);
  expect(later.to.x).toBeCloseTo(near.x - 25);

  const gap = (from: Point, to: Point, ...others: Player[]) => apart(to, linesAt(11, [
    sample(0, "wren", "blue", from), sample(0, "moth", "red", to), ...others,
  ], kill(10, "wren", "moth"))[0].to);
  // The map's edge keeps a portrait whole, its middle 32 units from the edge, which here is towards the killer. A corner
  // does it on both sides.
  expect(gap({ x: 480, y: 700 }, { x: 480, y: 1009 })).toBeCloseTo(1009 - 992 + 25);
  expect(gap({ x: 400, y: 400 }, { x: 1000, y: 1000 })).toBeCloseTo((1000 - 992) * Math.SQRT2 + 25);
  // Seen from Wren, a player 40 units behind Moth pushes Moth's portrait 8 units onto the line. One 10 units in front
  // pushes it 23 units past Moth's place, and one 4 units beside pushes it 26 units off the line: not between the two
  // places, so the head ends at the dot gap.
  expect(gap(wren, moth, sample(0, "reed", "red", { x: moth.x + 24, y: moth.y + 32 }))).toBeCloseTo(8 + 25);
  expect(gap(wren, moth, sample(0, "reed", "red", { x: moth.x - 6, y: moth.y - 8 }))).toBeCloseTo(5);
  expect(gap(wren, moth, sample(0, "reed", "red", { x: moth.x + 3.2, y: moth.y - 2.4 }))).toBeCloseTo(5);
  // There is no portrait any more when a later report has no place for Moth.
  expect(gap(wren, moth, sample(11, "moth", "red", null, false))).toBeCloseTo(5);
  // Revived, Moth first stands in the same place and then walks towards Wren. The line still ends where Moth died.
  expect(gap(wren, moth, sample(11, "moth", "red", moth))).toBeCloseTo(25);
  expect(gap(wren, moth, sample(11, "moth", "red", { x: moth.x - 42, y: moth.y - 56 }))).toBeCloseTo(5);
});

it("shows the direction with a larger head when the players stood almost on top of each other", () => {
  const lineOver = (distance: number) => linesAt(10, [
    sample(0, "wren", "blue", wren), sample(0, "moth", "red", { x: wren.x + distance, y: wren.y }),
  ], kill(10, "wren", "moth"))[0];
  // The map's dots at the two places would cover a whole arrow there, so the head alone lies in the middle. Moth's
  // portrait is pushed past Moth's place then, off the way.
  for (const distance of [3, 12]) {
    const { to, headSize } = lineOver(distance);
    expect(headSize).toBe(1.8);
    expect(to.x - 7.8 * 1.8 / 2).toBeCloseTo(wren.x + distance / 2);
  }
  const { from, headSize } = lineOver(18.1);
  expect(headSize).toBe(1);
  expect(from.x).toBeCloseTo(wren.x + 5);
  // When Wren has gone, Moth's portrait is back in its place and the head stands beside it.
  const [later] = linesAt(11, [
    sample(0, "wren", "blue", wren), sample(0, "moth", "red", { x: wren.x + 10, y: wren.y }),
    sample(11, "wren", "blue", { x: 100, y: 300 }),
  ], kill(10, "wren", "moth"));
  expect(later.headSize).toBe(1);
  expect(later.to.x).toBeCloseTo(wren.x + 10 - 25);
  expect(later.from).toEqual(later.to);
});

it("runs from one portrait to the other in every icon size", () => {
  const players = [sample(0, "wren", "blue", wren), sample(0, "moth", "red", moth)];
  for (const [icons, first, last] of [["small", 13.6, 18.6], ["large", 28, 33]] as const) {
    const [line] = linesWith(icons, 10, players, kill(10, "wren", "moth"));
    expect(apart(wren, line.from)).toBeCloseTo(first);
    expect(apart(line.to, moth)).toBeCloseTo(last);
  }
  // At 56 map units large portraits move aside, and medium ones don't.
  const close = [sample(0, "wren", "blue", wren), sample(0, "moth", "red", { x: wren.x + 56, y: wren.y })];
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
