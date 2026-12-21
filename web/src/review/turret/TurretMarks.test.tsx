import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { components } from "../../api/schema";
import { timestampMicros } from "../../api/timestamps";
import { getMapByName } from "../../map";
import { emptyFrame, indexRound, type Timeline } from "../../map/frame";
import { normalizedToGame } from "../../map/coordinates";
import { readFloor } from "../../map/floor";
import { abilityIconUrl } from "../../map/mapImages";
import { useMapImage } from "../../map/useMapImage";
import { mapProjection } from "../../map/projection";
import { ReplayMap } from "../ReplayMap";
import { TurretMarks } from "./TurretMarks";
import { TURRET_NOTE, turretPlacements } from "./turrets";

// The local game art installation must not determine which rendering paths are tested.
vi.mock("../../map/mapImages", async importOriginal => ({
  ...await importOriginal<typeof import("../../map/mapImages")>(), abilityIconUrl: vi.fn(),
}));
vi.mock("../../map/useMapImage", () => ({ useMapImage: vi.fn(() => ({ image: null, status: "failed" })) }));
vi.mock("../../map/floor", async importOriginal => ({
  ...await importOriginal<typeof import("../../map/floor")>(), readFloor: vi.fn(),
}));

// Invented: Juno (coach team) puts down a Turret with her aim recorded, then another with no aim; Pike's (opponent)
// has no recorded position.
const at = "2030-01-01T12:00:00Z";
const start = timestampMicros(at);
const first: components["schemas"]["Cast"] = {
  at: "2030-01-01T12:00:05Z", kind: "cast", time_recorded: true, player_id: "juno", ability_id: "turret",
  screen_deploy: false, charges_left: 0, cast_position: { x: 1200, y: -4200 }, cast_direction: { x: 0, y: 1 },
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
  const placements = turretPlacements({ ...timeline, events }, "blue");
  return <svg><TurretMarks placements={placements} mapName="Ascent" now={start + seconds * 1_000_000}
    view={view} /></svg>;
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

it("keeps a single visible Turret tag when a portrait covers the cast and aim is unknown", () => {
  const view = mapProjection(map, "attacker");
  const point = view.project(first.cast_position!);
  const placements = turretPlacements({ ...timeline, events: [{ ...first, cast_direction: null }] }, "blue");
  const { container } = render(<svg><TurretMarks placements={placements} mapName="Ascent" now={start + 6_000_000}
    view={view} icons={[{ player: timeline.players![0], ...point }]} /></svg>);
  expect(container.querySelectorAll(".cast-chip")).toHaveLength(1);
  expect(container.querySelector(".turret-cone")).toBeNull();
  const line = container.querySelector(".turret-leader");
  expect(line).toHaveAttribute("x1", String(point.x));
  expect(line).toHaveAttribute("y1", String(point.y));
  const tag = container.querySelector("foreignObject")!;
  expect(Math.hypot(Number(tag.getAttribute("x")) + 18 - point.x, Number(tag.getAttribute("y")) + 18 - point.y))
    .toBeGreaterThan(36);
});

it("keeps the displaced tag inside the saved Replay crop when the cast is near the right edge", () => {
  const game = { map: "Ascent", teams: [{ id: "blue", name: "Blue" }] } as components["schemas"]["Game"];
  const view = mapProjection(map, "attacker");
  const point = { x: 500, y: 500 };
  const cast = { ...first, cast_position: view.unproject(point), cast_direction: null };
  const player = { ...timeline.players![0], position: view.unproject({ x: point.x - 5, y: point.y }) };
  const data = { ...timeline, players: [player], events: [cast] };
  const frameAt = indexRound(data);
  const region = { x: 300, y: 400, width: 204, height: 200 };
  const { container } = render(<ReplayMap game={game} round={{ number: 1 } as components["schemas"]["Round"]}
    frame={frameAt(first.at)} frameAt={frameAt} start={start} seconds={5} glide={false} blueTeamId="blue"
    region={region} request={{ data, loading: false, error: null }} />);
  const tag = container.querySelector(".turret-mark foreignObject")!;
  const x = Number(tag.getAttribute("x"));
  const y = Number(tag.getAttribute("y"));
  expect(x + Number(tag.getAttribute("width"))).toBeLessThanOrEqual(region.x + region.width);
  expect(y + Number(tag.getAttribute("height"))).toBeLessThanOrEqual(region.y + region.height);
  expect(x).toBeGreaterThanOrEqual(region.x);
  expect(y).toBeGreaterThanOrEqual(region.y);
  expect(Math.hypot(x + 18 - 495, y + 18 - 500)).toBeGreaterThan(36);
  const leader = container.querySelector(".turret-leader")!;
  expect(Number(leader.getAttribute("x1"))).toBeCloseTo(point.x);
  expect(Number(leader.getAttribute("y1"))).toBeCloseTo(point.y);
});

it("uses installed art and gives the wall estimate its dashed cone when aim is missing", () => {
  const size = 128;
  const alpha = new Uint8ClampedArray(size * size);
  // An invented straight wall immediately left of the picture's centre.
  for (let index = 0; index < alpha.length; index++) if (index % size >= 62) alpha[index] = 255;
  vi.mocked(useMapImage).mockReturnValueOnce({ image: new Image(), status: "loaded" });
  vi.mocked(readFloor).mockReturnValueOnce({ size, alpha });
  vi.mocked(abilityIconUrl).mockReturnValueOnce("/invented/turret.png");
  const centred = { ...second, cast_position: normalizedToGame(map, { nx: .5, ny: .5 }) };
  render(marks(45, undefined, [centred]));
  const mark = screen.getByRole("img", { name: /Juno's Turret, facing estimated from the walls/ });
  expect(mark).toHaveAttribute("data-facing", "estimated");
  expect(mark.querySelector(".turret-cone")).toBeInTheDocument();
  expect(mark.querySelector(".cast-chip img")).toHaveAttribute("src", "/invented/turret.png");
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

it("shows a single mark and missing notice without player positions, up to the exact round end", () => {
  const game = { map: "Ascent", teams: [{ id: "blue", name: "Blue" }, { id: "red", name: "Red" }] } as
    components["schemas"]["Game"];
  const round = { number: 1, ended_at: "2030-01-01T12:00:30Z" } as components["schemas"]["Round"];
  const key = document.createElement("ul");
  const kill = { at: first.at, kind: "kill" as const, time_recorded: true, killer_id: "juno", victim_id: "pike" };
  const data = { ...timeline, events: [...timeline.events!, kill], players: [], roster: timeline.players!.map(({ player_id, team_id, name, missing }) =>
    ({ player_id, team_id, name, missing })) };
  const replay = (seconds: number) => <ReplayMap game={game} round={round} keySlot={{ element: key }}
    frame={emptyFrame} frameAt={null} start={start} seconds={seconds} glide={false} blueTeamId="blue"
    request={{ data, loading: false, error: null }} />;
  vi.mocked(abilityIconUrl).mockReturnValueOnce("/invented/turret.png");
  const { container, rerender } = render(replay(5));
  expect(container.querySelector(".turret-mark .cast-chip img")).toHaveAttribute("src", "/invented/turret.png");
  expect(screen.getByText("No player positions for this round.")).toBeInTheDocument();
  expect(container.querySelectorAll(".cast-chip")).toHaveLength(1);
  expect(key).toHaveTextContent("Turret cast and facing");
  expect(key).not.toHaveTextContent("Death");
  expect(container.querySelector(".recent-casts .cast-pin")).toBeNull();
  rerender(replay(29.999));
  expect(screen.getByRole("img", { name: /Juno's Turret/ })).toBeInTheDocument();
  expect(screen.getByText("No position for Pike's Turret")).toBeInTheDocument();
  rerender(replay(30));
  expect(container.querySelector(".turret-mark")).toBeNull();
  expect(screen.queryByText("No position for Pike's Turret")).toBeNull();
});
