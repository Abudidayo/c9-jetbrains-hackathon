import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";
import { getMapByName } from "../map";
import type { Timeline } from "../map/frame";
import { mapProjection } from "../map/projection";
import { BoardScaleContext } from "../map/zoom";
import { RecentCasts } from "./RecentCasts";

// Invented casts, including a simultaneous smoke and screen.
const at = "2030-01-01T12:00:00Z";
const start = timestampMicros(at);
const cast: components["schemas"]["Cast"] = {
  at, kind: "cast", time_recorded: true, player_id: "a", ability_id: "toxic-screen",
  screen_deploy: true, charges_left: 0, cast_position: { x: 1200, y: -4200 }, cast_direction: { x: 0, y: 1 },
  position_source: "supplement", missing: {},
};
const timeline: Timeline = {
  game_id: "practice", round_number: 1, missing: {}, alive: [], star_uses: [], events: [cast],
  players: [{ at, previous_event_at: null, player_id: "a", agent: "Viper", name: "Ivory", team_id: "blue",
    position: { x: 40, y: 80 }, alive: true, abilities: null, weapon: null, missing: {} }],
};

const map = getMapByName("Ascent")!;
function markers(seconds: number, events = timeline.events, view = mapProjection(map, "attacker")) {
  return <svg><RecentCasts timeline={{ ...timeline, events }} start={start} seconds={seconds} coachTeamId="blue"
    view={view} /></svg>;
}
afterEach(cleanup);

it("shows a brief cast at its own time and position, including after seeking backwards", () => {
  const transient = [{ ...cast, ability_id: "snake-bite" }];
  const { rerender } = render(markers(-.01, transient));
  expect(screen.queryByRole("img")).toBeNull();
  rerender(markers(0, transient));
  const marker = screen.getByRole("img", { name: "Ivory used Snake Bite here" });
  expect(marker).toHaveAttribute("data-team", "coach");
  const point = mapProjection(map, "attacker").project(cast.cast_position!);
  expect(marker.querySelector("circle")).toHaveAttribute("cx", String(point.x));
  expect(marker.querySelector("circle")).toHaveAttribute("cy", String(point.y));
  rerender(markers(3, transient));
  expect(screen.queryByRole("img")).toBeNull();
  rerender(markers(1, transient));
  expect(screen.getByText("Snake Bite")).toBeVisible();
});

it("rotates the projected aim with the board and skips missing casts, unrecorded times and unknown aim", () => {
  for (const side of ["attacker", "defender"] as const) {
    const view = mapProjection(map, side);
    const { container, unmount } = render(markers(1, [cast], view));
    const from = view.project(cast.cast_position!);
    const to = view.project({ ...cast.cast_position!, y: cast.cast_position!.y + 1 });
    const angle = Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
    expect(container.querySelector(".cast-direction")).toHaveAttribute("transform",
      `translate(${from.x} ${from.y}) rotate(${angle})`);
    unmount();
  }
  const { container } = render(markers(1, [
    { ...cast, cast_position: null }, { ...cast, time_recorded: false }, { ...cast, cast_direction: null },
  ]));
  expect(container.querySelector(".cast-direction")).toBeNull();
  expect(container.querySelectorAll(".cast-chip")).toHaveLength(1);
});

it("stacks simultaneous labels and never projects a smoke landing from aim", () => {
  const { container } = render(markers(1, [cast, { ...cast, ability_id: "poison-cloud" }]));
  expect(screen.getByText("Poison Cloud")).toBeVisible();
  const labels = container.querySelectorAll("foreignObject");
  expect([...container.querySelectorAll("line")].every(line =>
    line.compareDocumentPosition(labels[0]) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  expect(container.querySelectorAll(".cast-direction")).toHaveLength(1);
  const chips = container.querySelectorAll("foreignObject");
  expect(chips[0].getAttribute("y")).not.toBe(chips[1].getAttribute("y"));
});

it("keeps the first origin of a Toxic Screen switched on again elsewhere, through seeking and round changes", () => {
  const again = { ...cast, screen_deploy: false, at: "2030-01-01T12:00:10Z", cast_position: { x: 500, y: 800 } };
  const events = [again, cast];
  const { container, rerender } = render(markers(80, events));
  expect(container.querySelectorAll(".cast-chip[data-compact]")).toHaveLength(1);
  expect(container.querySelector(".cast-direction")).toBeInTheDocument();
  const origin = mapProjection(map, "attacker").project(cast.cast_position!);
  expect(screen.getByRole("img", { name: "Ivory used Toxic Screen here" }).querySelector("circle"))
    .toHaveAttribute("cx", String(origin.x));
  rerender(markers(11, events));
  expect(container.querySelectorAll(".cast-direction")).toHaveLength(1);
  expect(screen.getByRole("img", { name: /Toxic Screen cast direction and longest possible reach, estimated/ })
    .parentElement).not.toHaveAttribute("role", "img");
  rerender(markers(1, events));
  expect(screen.getByText("Toxic Screen")).toBeVisible();
  rerender(markers(-1, events));
  expect(screen.queryByRole("img")).toBeNull();
  rerender(markers(80, []));
  expect(screen.queryByRole("img")).toBeNull();
});

it("never takes a Toxic Screen switched on elsewhere for where the wall starts", () => {
  // Invented: Viper sends the screen out at 0:00 with no recorded position, then switches it on at 0:10 elsewhere.
  const deploy = { ...cast, cast_position: null };
  const again = { ...cast, screen_deploy: false, at: "2030-01-01T12:00:10Z", cast_position: { x: 500, y: 800 } };
  const { container, rerender } = render(markers(11, [deploy, again]));
  expect(container.querySelector(".cast-direction")).toBeNull();
  // The switch-on shows briefly where she stood then, as any use does.
  expect(screen.getByText("Toxic Screen")).toBeVisible();
  rerender(markers(80, [deploy, again]));
  expect(container.querySelector(".cast-pin")).toBeNull();
  // Her inventory already showed the screen spent: the deploy itself was not recorded, so this use is a switch-on.
  const spent = { ...timeline.players![0], at: "2030-01-01T12:00:05Z",
    abilities: [{ id: "toxic-screen", charges: 0, missing: {} }] };
  const { container: unrecorded } = render(<svg><RecentCasts timeline={{ ...timeline, events: [again],
    players: [...timeline.players!, spent] }} start={start} seconds={80} coachTeamId="blue"
    view={mapProjection(map, "attacker")} /></svg>);
  expect(unrecorded.querySelector(".cast-pin")).toBeNull();
});

it("tags utility placed at a spot the player aimed at as used from here, dashed and with no ripple", () => {
  // Invented: Vyse puts an Arc Rose through a wall.
  const players = timeline.players!.map(player => ({ ...player, agent: "Vyse" }));
  render(<svg><RecentCasts timeline={{ ...timeline, players, events: [{ ...cast, ability_id: "arc-rose",
    cast_direction: null }] }} start={start} seconds={.5} coachTeamId="blue" view={mapProjection(map, "attacker")} /></svg>);
  const rose = screen.getByRole("img", { name: "Ivory used Arc Rose from here; where it was placed is not in the data" });
  const pin = rose.querySelector(".cast-pin")!;
  expect(pin).toHaveAttribute("data-afar", "true");
  expect(pin.querySelectorAll("circle")).toHaveLength(1);
  expect(pin.querySelector("line")).toHaveAttribute("stroke-dasharray", "5 4");
});

it("never leaves a trap, device or thrown utility at the caster for the round", () => {
  // Invented: Vyse puts an Arc Rose through a wall, and other utility that is placed away from where its player stood.
  const placed = ["arc-rose", "trapwire", "turret", "trademark", "rendezvous", "sonic-sensor", "shear",
    "cyber-cage", "spycam", "poison-cloud", "nanoswarm", "dark-cover"];
  const events = placed.map(ability_id => ({ ...cast, ability_id, cast_direction: null }));
  const { container, rerender } = render(markers(1, events));
  expect(screen.getByRole("img", { name: "Ivory used Cyber cage here" })).toBeInTheDocument();
  rerender(markers(3, events));
  expect(container.querySelector(".cast-pin")).toBeNull();
  rerender(markers(60, events));
  expect(container.querySelector(".cast-pin")).toBeNull();
});

it("tags Astra's utility as cast from where she stood, dashed and with no ripple, never as where it acted", () => {
  const astra = (ability_id: string, at: string) => ({ ...cast, ability_id, at, cast_direction: null });
  const events = [astra("astral-form", at), astra("nebula", "2030-01-01T12:00:00.200Z"),
    astra("gravity-well", "2030-01-01T12:00:00.400Z")];
  const players = timeline.players!.map(player => ({ ...player, agent: "Astra" }));
  const { container } = render(<svg><RecentCasts timeline={{ ...timeline, players, events }} start={start} seconds={.5}
    coachTeamId="blue" view={mapProjection(map, "attacker")} /></svg>);
  const nebula = screen.getByRole("img", { name: "Ivory used Nebula from here; where it was placed is not in the data" });
  const pin = nebula.querySelector(".cast-pin")!;
  expect(pin).toHaveAttribute("data-afar", "true");
  expect(pin.querySelectorAll("circle")).toHaveLength(1);
  expect(pin.querySelector("line")).toHaveAttribute("stroke-dasharray", "5 4");
  expect(container.querySelectorAll("foreignObject.cast-pin[data-afar]")).toHaveLength(3);
  expect(container.querySelector(".cast-direction")).toBeNull();
  // A star is not a device left where she stood: nothing stays once the tags fade.
  const { container: later } = render(<svg><RecentCasts timeline={{ ...timeline, players, events }} start={start}
    seconds={60} coachTeamId="blue" view={mapProjection(map, "attacker")} /></svg>);
  expect(later.querySelector(".cast-pin")).toBeNull();
  // A Jett smoke thrown from the same spot keeps its solid tag and ripple.
  cleanup();
  render(markers(.5, [{ ...cast, ability_id: "cloudburst" }]));
  expect(screen.getByRole("img", { name: /used Cloudburst here$/ }).querySelectorAll("circle")).toHaveLength(2);
});

it("names no cast outside the part of the map a picture shows", () => {
  const view = mapProjection(map, "attacker");
  const point = view.project(cast.cast_position!);
  const box = (x: number) => ({ unit: 1, zoom: 1, mark: 1, visible: { x, y: point.y - 100, width: 200, height: 200 } });
  const shown = (x: number) => render(
    <BoardScaleContext value={box(x)}>{markers(1, [{ ...cast, ability_id: "snake-bite" }], view)}</BoardScaleContext>);
  const inside = shown(point.x - 100);
  expect(screen.getByRole("img", { name: "Ivory used Snake Bite here" })).toBeInTheDocument();
  inside.unmount();
  const { container } = shown(point.x + 300);
  expect(screen.queryByRole("img")).toBeNull();
  expect(container.querySelector(".cast-chip")).toBeNull();
});

it("draws a Toxic Screen's line through the part of the map in sight, without a name, when Viper stood outside it", () => {
  const view = mapProjection(map, "attacker");
  const origin = view.project(cast.cast_position!);
  const reach = view.project({ ...cast.cast_position!, y: cast.cast_position!.y + 1000 });
  // A box a little along the line, with where Viper stood outside it.
  const middle = { x: (origin.x + reach.x) / 2, y: (origin.y + reach.y) / 2 };
  const box = (dx: number) => ({ unit: 1, zoom: 2, mark: 1,
    visible: { x: middle.x - 20 + dx, y: middle.y - 20, width: 40, height: 40 } });
  expect(Math.abs(reach.x - origin.x) + Math.abs(reach.y - origin.y)).toBeGreaterThan(60);
  const shown = (dx: number) => render(<BoardScaleContext value={box(dx)}>{markers(80)}</BoardScaleContext>);
  const through = shown(0);
  expect(screen.getByRole("img", { name: /Toxic Screen cast direction/ })).toBeInTheDocument();
  expect(through.container.querySelector(".cast-pin")).toBeNull();
  through.unmount();
  // A box the line never crosses has none of it.
  const away = shown(400);
  expect(away.container.querySelector(".cast-direction")).toBeNull();
  expect(away.container.querySelector(".cast-pin")).toBeNull();
});

it("never puts two names on top of each other, also in a box too small to stack them in", () => {
  const view = mapProjection(map, "attacker");
  const point = view.project(cast.cast_position!);
  // About as tall as one tag, and zoomed in so far that the tags grow.
  const box = { unit: 1, zoom: 8, mark: 1.6, visible: { x: point.x - 20, y: point.y - 30, width: 40, height: 60 } };
  const { container } = render(<BoardScaleContext value={box}>
    {markers(1, [cast, { ...cast, ability_id: "poison-cloud" }], view)}
  </BoardScaleContext>);
  const chips = [...container.querySelectorAll("foreignObject")];
  expect(chips).toHaveLength(2);
  expect(chips[0].getAttribute("y")).not.toBe(chips[1].getAttribute("y"));
});

it("finds room for every name when two uses are close together in a small part of the map", () => {
  const real = mapProjection(map, "attacker");
  const spots = [{ x: 500, y: 700 }, { x: 500, y: 719 }];
  const view = { ...real, project: (at: { x: number; y: number }) => spots[at.x] };
  const box = { unit: 1, zoom: 4, mark: 1, visible: { x: 380, y: 560, width: 240, height: 200 } };
  const uses = spots.map((_, x) => ({ ...cast, ability_id: "snake-bite", cast_position: { x, y: 0 } }));
  for (const order of [uses, [...uses].reverse()]) {
    const { container, unmount } = render(<BoardScaleContext value={box}>{markers(1, order, view)}</BoardScaleContext>);
    const tops = [...container.querySelectorAll("foreignObject")].map(chip => Number(chip.getAttribute("y")));
    expect(tops).toHaveLength(2);
    expect(Math.abs(tops[0] - tops[1])).toBeGreaterThanOrEqual(36);
    unmount();
  }
});
