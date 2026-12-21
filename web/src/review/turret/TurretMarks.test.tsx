import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { timestampMicros } from "../../api/timestamps";
import { getMapByName } from "../../map";
import { emptyFrame, type Timeline } from "../../map/frame";
import { mapProjection } from "../../map/projection";
import { ReplayMap } from "../ReplayMap";
import { TurretMarks } from "./TurretMarks";
import { TURRET_NOTE } from "./turrets";

// Invented: Juno (coach team) puts down a Turret with her aim recorded, then another with no aim; Pike's (opponent)
// has no recorded position.
const at = "2030-01-01T12:00:00Z";
const start = timestampMicros(at);
const first: components["schemas"]["Cast"] = {
  at: "2030-01-01T12:00:05Z", kind: "cast", time_recorded: true, player_id: "juno", ability_id: "turret",
  charges_left: 0, cast_position: { x: 1200, y: -4200 }, cast_direction: { x: 0, y: 1 },
  position_source: "supplement", missing: {},
};
const second = { ...first, at: "2030-01-01T12:00:40Z", cast_position: { x: 900, y: -3000 }, cast_direction: null };
const lost = { ...first, player_id: "pike", cast_position: null, cast_direction: null };
const sample = (player: string, team: string, name: string) => ({
  at, previous_event_at: null, player_id: player, agent: "Killjoy", name, team_id: team, position: { x: 40, y: 80 },
  alive: true, abilities: null, weapon: null, missing: {},
});
const timeline: Timeline = {
  game_id: "practice", round_number: 1, missing: {}, alive: [], star_uses: [], events: [first, second, lost],
  players: [sample("juno", "blue", "Juno"), sample("pike", "red", "Pike")],
};

const map = getMapByName("Ascent")!;
function marks(seconds: number, view = mapProjection(map, "attacker"), events = timeline.events) {
  return <svg><TurretMarks timeline={{ ...timeline, events }} mapName="Ascent" start={start} seconds={seconds}
    coachTeamId="blue" view={view} /></svg>;
}
afterEach(cleanup);

it("keeps a Turret where Killjoy stood from its use until her next one, also when seeking back", () => {
  const view = mapProjection(map, "attacker");
  const { container, rerender } = render(marks(4));
  expect(screen.queryByRole("img")).toBeNull();
  rerender(marks(30));
  const mark = screen.getByRole("img", { name: `Juno's Turret, facing the way she aimed. ${TURRET_NOTE}` });
  expect(mark).toHaveAttribute("data-team", "coach");
  expect(mark.querySelector("title")).toHaveTextContent(TURRET_NOTE);
  const point = view.project(first.cast_position!);
  const tag = container.querySelector("foreignObject")!;
  expect(Number(tag.getAttribute("x")) + 18).toBeCloseTo(point.x);
  expect(Number(tag.getAttribute("y")) + 18).toBeCloseTo(point.y);
  expect(tag.querySelector(".cast-chip")).toHaveTextContent("T");

  // Her next Turret takes its place. Without her aim, and with no map picture to read the walls from, the facing is
  // unknown and no cone is drawn.
  rerender(marks(90));
  const next = screen.getByRole("img", { name: `Juno's Turret, facing unknown. ${TURRET_NOTE}` });
  expect(next).toHaveAttribute("data-facing", "unknown");
  expect(next.querySelector(".turret-cone")).toBeNull();
  expect(screen.getAllByRole("img")).toHaveLength(1);
  rerender(marks(39));
  expect(screen.getByRole("img")).toHaveAttribute("data-facing", "aimed");
});

it("turns the cone of her aim with the board, from the same map spot", () => {
  for (const side of ["attacker", "defender"] as const) {
    const view = mapProjection(map, side);
    const { container, unmount } = render(marks(30, view));
    const from = view.project(first.cast_position!);
    const to = view.project({ ...first.cast_position!, y: first.cast_position!.y + 1 });
    const angle = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
    expect(container.querySelector(".turret-cone")).toHaveAttribute("transform",
      `translate(${from.x} ${from.y}) rotate(${angle})`);
    unmount();
  }
});

it("draws no Turret with no recorded position or time, or of another ability", () => {
  render(marks(30, undefined, [lost, { ...first, time_recorded: false }, { ...first, ability_id: "alarmbot" }]));
  expect(screen.queryByRole("img")).toBeNull();
});

it("lists a standing Turret with no recorded position as missing, and explains the marks in the map key", () => {
  const game = { map: "Ascent", teams: [{ id: "blue", name: "Blue" }, { id: "red", name: "Red" }] } as
    components["schemas"]["Game"];
  const replay = (seconds: number, key?: HTMLElement) => <ReplayMap game={game} keySlot={key ? { element: key } : undefined} round={{ number: 1 } as components["schemas"]["Round"]}
    frame={emptyFrame} frameAt={() => emptyFrame} start={start} seconds={seconds} glide={false} blueTeamId="blue"
    request={{ data: timeline, loading: false, error: null }} />;
  const { rerender } = render(replay(2));
  expect(screen.queryByText("No position for Pike's Turret")).toBeNull();
  rerender(replay(30));
  expect(screen.getByText("No position for Pike's Turret")).toBeInTheDocument();
  expect(screen.getByText(TURRET_NOTE)).toBeInTheDocument();

  const key = document.createElement("ul");
  rerender(replay(30, key));
  expect(screen.getByText("No position for Pike's Turret")).toBeInTheDocument();
  expect(screen.queryByText(TURRET_NOTE)).toBeNull();
  const entry = Array.from(key.children).find(item => item.textContent === "Turret cast and facing");
  expect(entry).toHaveAttribute("title", TURRET_NOTE);
  expect(entry?.querySelector("svg")).not.toBeNull();
});
