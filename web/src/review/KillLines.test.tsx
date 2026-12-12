import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";
import { getMapByName } from "../map";
import { indexRound } from "../map/frame";
import { mapProjection } from "../map/projection";
import { KillLines } from "./KillLines";

type Player = components["schemas"]["PlayerSample"];
type Point = { x: number; y: number };

// An invented round on a map from the game. Wren plays for the coach's team, Moth against it.
const view = mapProjection(getMapByName("Ascent")!, "attacker");
const at = (seconds: number) => `2030-01-01T12:00:${String(seconds).padStart(2, "0")}Z`;
const sample = (seconds: number, name: string, team_id: string, place: Point | null, alive = true): Player => ({
  player_id: name, team_id, name, agent: null, at: at(seconds), previous_event_at: at(seconds),
  position: place && view.unproject(place), alive, abilities: null, missing: {},
});
const kill = (seconds: number, killer_id: string, victim_id: string) =>
  ({ kind: "kill" as const, time_recorded: true, at: at(seconds), killer_id, victim_id });
const wren = { x: 400, y: 300 };
const moth = { x: 700, y: 700 };

function linesAt(seconds: number, players: Player[], ...events: ReturnType<typeof kill>[]) {
  const timeline = { game_id: "invented-test", round_number: 1, roster: [], players, events, missing: {} };
  const { container, unmount } = render(<svg>
    <KillLines timeline={timeline} frameAt={indexRound(timeline)} start={timestampMicros(at(0))} seconds={seconds}
      coachTeamId="blue" view={view} />
  </svg>);
  const numbers = (text: string | null) => (text?.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);
  const lines = [...container.querySelectorAll<SVGGElement>("[data-team]")].map(group => {
    // The path runs along its own x axis, turned around the place where the victim died.
    const [x, y, degrees] = numbers(group.getAttribute("transform"));
    const [from, , to] = numbers(group.querySelector(".review-kill-line")!.getAttribute("d"));
    const [tip, headSize] = numbers(group.querySelector(".review-kill-head")!.getAttribute("transform"));
    expect(tip).toBe(to);
    const turn = degrees * Math.PI / 180;
    const place = (along: number) => ({ x: x + along * Math.cos(turn), y: y + along * Math.sin(turn) });
    return { team: group.dataset.team, label: group.getAttribute("aria-label"),
      opacity: Number(group.getAttribute("opacity")), from: place(from), to: place(to), headSize };
  });
  unmount();
  return lines;
}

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
  expect(apart(close.to, wren)).toBeCloseTo(5);
  // A portrait that moved aside for someone else doesn't change the line.
  expect(apart(wren, far.from)).toBeCloseTo(20);
  expect(apart(far.to, moth)).toBeCloseTo(25);
});

it("still points at the player who died when the two stood almost on top of each other", () => {
  const lineOver = (distance: number) => linesAt(10, [
    sample(0, "wren", "blue", wren), sample(0, "moth", "red", { x: wren.x + distance, y: wren.y }),
  ], kill(10, "wren", "moth"))[0];
  // The gaps at its ends shrink to leave room for the arrow's head, 7.8 map units long.
  const near = lineOver(12);
  expect(near.from.x).toBeCloseTo(wren.x + 2.1);
  expect(near.to.x).toBeCloseTo(wren.x + 9.9);
  expect(near.headSize).toBe(1);
  // With less room than that the head fills the space between the two places, and never reaches behind the killer.
  const nearer = lineOver(3);
  expect(nearer.from.x).toBeCloseTo(wren.x);
  expect(nearer.to.x).toBeCloseTo(wren.x + 3);
  expect(nearer.headSize * 7.8).toBeCloseTo(3);
});

it("draws nothing without both places, or when they are the same", () => {
  const players = [sample(0, "wren", "blue", wren), sample(0, "moth", "red", null), sample(0, "reed", "red", wren)];
  expect(linesAt(10, players, kill(10, "wren", "moth"))).toEqual([]);
  expect(linesAt(10, players, kill(10, "moth", "wren"))).toEqual([]);
  expect(linesAt(10, players, kill(10, "wren", "unknown"))).toEqual([]);
  expect(linesAt(10, players, kill(10, "wren", "wren"))).toEqual([]);
  expect(linesAt(10, players, kill(10, "reed", "wren"))).toEqual([]);
});
