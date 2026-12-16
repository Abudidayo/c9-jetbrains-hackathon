import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { MapView } from "./MapView";
import type { MapLayer, MapViewProps } from "./MapView";
import { agentPortraitUrl, mapImageUrl } from "./mapImages";
import snapshot from "./data/map-metadata.json";
import { AppearanceContext, defaultAppearance, iconScale } from "./appearance";
import type { Appearance } from "./appearance";
import { playerMarkers, PORTRAIT_SIZE } from "./layout";
import { emptyFrame, indexRound } from "./frame";
import { getMapByName } from "./catalog";
import { mapProjection } from "./projection";

vi.mock(import("./mapImages"), async importActual => {
  const actual = await importActual();
  return { ...actual, agentPortraitUrl: vi.fn(actual.agentPortraitUrl), mapImageUrl: vi.fn(actual.mapImageUrl) };
});

// Invented round. The world point has a hand-computed answer on Ascent in the archive.
const point = { x: 5000, y: -4000 };
const first = "2030-01-01T12:00:00Z";
const plant = "2030-01-01T12:00:05.123456Z";
const after = "2030-01-01T12:00:10Z";
const player = { player_id: "wren", team_id: "blue", name: "Wren", agent: "KAY/O",
  at: first, previous_event_at: null, position: point, alive: true, weapon: "Vandal", abilities: [], missing: {} };
const props: MapViewProps = {
  mapName: " Ascent ", coachTeamId: "blue", at: first,
  timeline: {
    game_id: "invented-test", round_number: 1, missing: {}, alive: [],
    players: [
      player,
      { ...player, player_id: "moth", team_id: "red", name: "Moth", agent: "Sage", weapon: null, position: { x: 0, y: -2000 } },
      { ...player, at: plant, alive: false, position: { x: 4100, y: -3000 } },
    ],
    events: [
      { kind: "spike", time_recorded: true, at: first, action: "player-started-plantBomb", player_id: "moth", missing: {} },
      { kind: "spike", time_recorded: true, at: plant, action: "player-completed-plantBomb", player_id: "moth", missing: {} },
      { kind: "spike", time_recorded: true, at: after, action: "player-completed-explodeBomb", player_id: null, missing: {} },
    ],
  },
};

const looking = (look: Partial<Appearance>, map: ReactNode) =>
  <AppearanceContext value={{ ...defaultAppearance, ...look }}>{map}</AppearanceContext>;

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

it("puts each face and both layer slots on the same rotated map", () => {
  const dot: MapLayer = ({ project }) => {
    const { x, y } = project(point);
    return <circle cx={x} cy={y} r="2" />;
  };
  const { container, rerender } = render(looking({}, <MapView {...props} underlay={dot}>{dot}</MapView>));
  const board = screen.getByRole("group", { name: "Ascent map" });
  expect(board).toHaveAttribute("preserveAspectRatio", "xMidYMid meet");
  expect(board).toHaveAttribute("viewBox", "0 0 1024 1024");
  expect(screen.getByText("A Main")).toBeInTheDocument();
  const dots = container.querySelectorAll('circle[r="2"]');
  expect(dots).toHaveLength(2);
  const wren = screen.getByRole("button", { name: /^Wren/ });
  for (const mark of dots) {
    const x = mark.getAttribute("cx");
    const y = mark.getAttribute("cy");
    // Raw normalized (0.533895, 0.223242): the attacker side shows the map picture as it comes.
    expect(Number(x)).toBeCloseTo(546.70848, 5);
    expect(Number(y)).toBeCloseTo(228.599808, 5);
    expect(wren.closest("g")).toHaveAttribute("transform", `translate(${x} ${y})`);
  }
  expect(dots[0].compareDocumentPosition(wren) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(dots[1].compareDocumentPosition(wren) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(wren).toHaveAttribute("data-team", "coach");
  expect(screen.getByRole("button", { name: /^Moth/ })).toHaveAttribute("data-team", "opponent");
  rerender(looking({ viewFrom: "defender" }, <MapView {...props} />));
  expect(wren).toHaveAttribute("data-team", "coach");
  expect(wren.closest("g")?.getAttribute("transform")).not.toContain(dots[0].getAttribute("cx"));
});

it("shows recorded states when scrubbing forward and back, including the precise plant time", () => {
  const { rerender } = render(<MapView {...props} at={after} />);
  expect(screen.getByText("Spike exploded")).toBeInTheDocument();
  rerender(<MapView {...props} at="2030-01-01T13:00:05.123456+01:00" />);
  expect(screen.getByText("Spike planted - spot unknown")).toBeInTheDocument();
  const dead = screen.getByRole("button", { name: /^Wren.*Dead/ });
  expect(dead).toHaveAttribute("data-dead", "true");
  expect(dead.querySelector(".map-death")).toBeInTheDocument();
  expect(dead.querySelector("img, span")).toBeNull();
  expect(screen.queryByRole("button", { name: /carrying the spike/i })).toBeNull();
  rerender(<MapView {...props} at="2030-01-01T12:00:05.123455Z" />);
  expect(screen.getByRole("button", { name: /Moth.*carrying the spike/i })).toBeInTheDocument();
  const alive = screen.getByRole("button", { name: /^Wren/ });
  expect(alive).toHaveAttribute("data-dead", "false");
  expect(alive.querySelector(".map-death")).toBeNull();
  expect(alive.querySelector("img, span")).toBeInTheDocument();
  rerender(<MapView {...props} at="2030-01-01T11:59:59Z" />);
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  expect(screen.getByText("No player positions yet.")).toBeInTheDocument();
});

it("shows the name, agent and weapon by pointer and keyboard, with a portrait fallback", async () => {
  const user = userEvent.setup();
  vi.mocked(agentPortraitUrl).mockReturnValue("/game-assets/invented-agent.png");
  render(<MapView {...props} />);
  const marker = screen.getByRole("button", { name: /^Wren/ });
  expect(marker.querySelector("img")).toHaveAttribute("src", "/game-assets/invented-agent.png");
  fireEvent.error(marker.querySelector("img")!);
  expect(marker.querySelector("img")).toBeNull();
  await user.hover(marker);
  expect(screen.getByRole("tooltip")).toHaveTextContent("WrenKAY/OVandal");
  await user.unhover(marker);
  expect(screen.queryByRole("tooltip")).toBeNull();
  await user.tab();
  expect(marker).toHaveFocus();
  expect(marker).toHaveAccessibleName("Wren, KAY/O, Vandal");
  expect(screen.getByRole("tooltip")).toHaveTextContent("Vandal");
  await user.hover(screen.getByRole("button", { name: /^Moth, Sage, Weapon unavailable/ }));
  expect(screen.getByRole("tooltip")).toHaveTextContent("MothSageWeapon unavailable");
});

it("keeps unavailable positions, maps and streams explicit", () => {
  const { rerender } = render(<MapView {...props} mapName={null} />);
  expect(screen.getByText("Map name unavailable.")).toBeInTheDocument();
  rerender(<MapView {...props} timeline={{ ...props.timeline, players: [ { ...player, position: null } ] }} />);
  expect(screen.getByText("No position for Wren")).toBeInTheDocument();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  rerender(<MapView {...props} timeline={{ ...props.timeline, players: null, events: null, missing: { players: "No timed player observations were recorded for this round." } }} />);
  expect(screen.getByText("No player positions for this round.")).toBeInTheDocument();
  expect(screen.queryByText(/timed player observations/i)).toBeNull();
  rerender(<MapView {...props} timeline={{ ...props.timeline, players: [] }} />);
  expect(screen.getByText("No player positions for this round.")).toBeInTheDocument();
  expect(screen.getByText("Spike carrier unknown")).toBeInTheDocument();
  rerender(<MapView {...props} showPlayers={false}>{() => <text>Invented cast</text>}</MapView>);
  expect(screen.getByText("Invented cast")).toBeInTheDocument();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
});

it("describes unknown player details without showing a character ID", async () => {
  const user = userEvent.setup();
  const unknown = { ...player, name: null, alive: null, agent: "00000000-0000-4000-8000-000000000001" };
  render(<MapView {...props} timeline={{ ...props.timeline, players: [unknown] }} />);
  const marker = screen.getByRole("button", { name: /Unknown player, Unknown agent/ });
  expect(marker).toHaveTextContent("?");
  await user.hover(marker);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Unknown whether this player was alive");
  expect(screen.getByRole("tooltip")).not.toHaveTextContent(unknown.agent);
});

it("clears the carrier at a recorded death, and ignores an incomplete defuse", () => {
  const frame = indexRound({ ...props.timeline, events: [
    { kind: "spike", time_recorded: true, at: first, action: "player-completed-pickupBomb", player_id: "wren", missing: {} },
    { kind: "kill", time_recorded: true, at: plant, killer_id: "moth", victim_id: "wren" },
    { kind: "spike", time_recorded: true, at: after, action: "player-started-defuseBomb", player_id: "moth", missing: {} },
  ] });
  expect(frame(first).spike).toEqual({ kind: "carried", playerId: "wren" });
  expect(frame(after).spike).toEqual({ kind: "dropped" });
});

// The leader of each icon drawn away from its player's place: a thin line from the icon's edge and a dot on the place.
function leaders(container: HTMLElement) {
  return [...container.querySelectorAll(".map-leaders g")].map(leader => {
    const line = leader.querySelector("line")!;
    const dot = leader.querySelector("circle")!;
    const number = (element: Element, name: string) => Number(element.getAttribute(name));
    return { x1: number(line, "x1"), y1: number(line, "y1"), x2: number(line, "x2"), y2: number(line, "y2"),
      dot: { x: number(dot, "cx"), y: number(dot, "cy") } };
  });
}

it("fans coincident players out into separate pointer targets, each with a leader to the shared place", async () => {
  const user = userEvent.setup();
  const names = ["Alto", "Briar", "Crane", "Dove", "Elk", "Fox", "Finch", "Gull", "Hare", "Ibis"];
  const players = names.map(name => ({ ...player, player_id: name, name }));
  const { container } = render(<MapView {...props} timeline={{ ...props.timeline, players }} />);
  const drawn = leaders(container);
  expect(drawn).toHaveLength(names.length);
  const centres = [];
  for (const [index, name] of names.entries()) {
    const portrait = screen.getByRole("button", { name: new RegExp(`^${name}`) }).closest("g")!;
    const [x, y] = portrait.getAttribute("transform")!.slice(10, -1).split(" ").map(Number);
    // The dot is on the true place; the line runs from it to the edge of the icon, never across the face.
    const leader = drawn[index];
    expect(leader.dot.x).toBeCloseTo(546.70848, 5);
    expect(leader.dot.y).toBeCloseTo(228.599808, 5);
    expect([leader.x1, leader.y1]).toEqual([leader.dot.x, leader.dot.y]);
    expect(Math.hypot(leader.x2 - x, leader.y2 - y)).toBeCloseTo(PORTRAIT_SIZE / 2, 5);
    for (const centre of centres) expect(Math.hypot(x - centre.x, y - centre.y)).toBeGreaterThan(48);
    centres.push({ x, y });
    const button = screen.getByRole("button", { name: new RegExp(`^${name}`) });
    expect(button.closest("g")).toHaveAttribute("transform", `translate(${x} ${y})`);
    await user.hover(button);
    expect(screen.getByRole("tooltip")).toHaveTextContent(name);
  }
});

it("draws the portrait at the eased position during playback", () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(100);
  const view = mapProjection(getMapByName("Ascent")!, "attacker");
  const frame = (gap: number) => ({
    ...emptyFrame,
    players: [
      { ...player, position: view.unproject({ x: 300, y: 400 }) },
      { ...player, player_id: "moth", name: "Moth", position: view.unproject({ x: 300 + gap, y: 400 }) },
    ],
  });
  const map = (gap: number) => <MapView mapName="Ascent" coachTeamId="blue" hasSamples glide frame={frame(gap)} />;
  const { container, rerender } = render(map(60));
  // Far enough apart, each icon is on its own place, so there is no leader.
  expect(leaders(container)).toHaveLength(0);

  now.mockReturnValue(116);
  // 20 units apart, each icon has to move 18 aside to keep 56 between them.
  rerender(map(20));
  const portrait = screen.getByRole("button", { name: /^Wren/ }).closest("g")!;
  const [x, y] = portrait.getAttribute("transform")!.slice(10, -1).split(" ").map(Number);
  expect(x).toBeCloseTo(300 - 18 * (1 - Math.exp(-16 / 90)));
  expect(y).toBeCloseTo(400);
  // Under 3 units off its place so far, still over it, so no leader yet.
  expect(leaders(container)).toHaveLength(0);

  // Once the icons have eased apart, a leader runs from Wren's true place to the edge of the icon.
  now.mockReturnValue(2000);
  rerender(map(20));
  const [settledX] = screen.getByRole("button", { name: /^Wren/ }).closest("g")!.getAttribute("transform")!
    .slice(10, -1).split(" ").map(Number);
  expect(settledX).toBeCloseTo(282);
  const wren = leaders(container).find(leader => Math.abs(leader.dot.x - 300) < 1e-6)!;
  expect(wren.dot.y).toBeCloseTo(400);
  // The place is under the icon (18 units off, the icon 24 wide each way), so the line has no length.
  expect(wren.x2).toBeCloseTo(300);
  expect(wren.y2).toBeCloseTo(400);
});

it.each(["smooth", "recorded", "routes"] as const)("draws leaders for spread icons in the %s style", movement => {
  const players = ["Alto", "Briar"].map(name => ({ ...player, player_id: name, name }));
  const { container, rerender } = render(looking({ movement },
    <MapView {...props} timeline={{ ...props.timeline, players }} />));
  expect(leaders(container)).toHaveLength(2);
  rerender(looking({ movement }, <MapView {...props} timeline={{ ...props.timeline, players: [player] }} />));
  expect(leaders(container)).toHaveLength(0);
});

it("moves crowded icons a little at a time as one player walks past another, never regrouping at once", () => {
  // Invented: Moth walks past Wren, 10 map units to the side, one map unit at a time.
  let previous: ReturnType<typeof playerMarkers<{ position: { x: number; y: number } }>> | undefined;
  let largest = 0;
  for (let x = 150; x <= 450; x++) {
    const markers = playerMarkers([{ position: { x: 300, y: 400 } }, { position: { x, y: 410 } }], point => point);
    for (const [index, marker] of markers.entries()) {
      if (previous) largest = Math.max(largest, Math.hypot(marker.x - previous[index].x, marker.y - previous[index].y));
    }
    previous = markers;
  }
  expect(largest).toBeLessThan(5);
});

// Invented Ascent positions. Adjacent chain links are 650 cm = 46.592 SVG units.
it.each([
  { scenario: "the reported pair 600 cm apart", xs: [5000, 5600] },
  { scenario: "two coincident players and a nearby third", xs: [5000, 5000, 5391] },
  { scenario: "a chain joined by the last player in the input", xs: [5000, 6300, 5650] },
  { scenario: "a neighbouring portrait reached by a fanned pair", xs: [5000, 5000, 5725] },
])("separates $scenario around their centre, keeping each true position", ({ xs }) => {
  const players = xs.map((x, i) => ({ ...player, player_id: String(i), position: { x, y: -4000 } }));
  const view = mapProjection(getMapByName("Ascent")!, "attacker");
  const markers = playerMarkers(players, view.project);
  expect(markers).toHaveLength(players.length);
  const centres: { x: number; y: number }[] = [];
  let totalX = 0;
  let totalY = 0;
  for (const [i, { anchor, x, y }] of markers.entries()) {
    const anchorX = 546.70848;
    const anchorY = 228.599808 - (xs[i] - 5000) * 0.00007 * 1024;
    expect(anchor.x).toBeCloseTo(anchorX, 5);
    expect(anchor.y).toBeCloseTo(anchorY, 5);
    totalX += anchorX;
    totalY += anchorY;
    for (const other of centres) expect(Math.hypot(x - other.x, y - other.y)).toBeGreaterThanOrEqual(48);
    centres.push({ x, y });
    // No icon covers another player's place.
    for (const other of markers) {
      if (other.anchor !== anchor) expect(Math.hypot(x - other.anchor.x, y - other.anchor.y)).toBeGreaterThan(24);
    }
  }
  // Keeping clear of each other's places can move the group as a whole a little.
  expect(centres.reduce((sum, p) => sum + p.x, 0)).toBeCloseTo(totalX, -1);
  expect(centres.reduce((sum, p) => sum + p.y, 0)).toBeCloseTo(totalY, -1);
});

it("keeps a lone player inside the edge, with a leader to the place at the edge", () => {
  const atSpawn = { ...player, position: { x: -6025, y: -400 } };
  const { container } = render(<MapView {...props} mapName="Sunset" timeline={{ ...props.timeline, players: [atSpawn] }} />);
  const portrait = screen.getByRole("button", { name: /^Wren/ }).closest("g")!;
  const [x, y] = portrait.getAttribute("transform")!.slice(10, -1).split(" ").map(Number);
  expect(x).toBeCloseTo(480.0512, 4);
  expect(y + 24).toBeLessThanOrEqual(1024);
  // Moved in from the edge more than a few map units, so the true place keeps its dot and leader.
  const [leader] = leaders(container);
  expect(leaders(container)).toHaveLength(1);
  expect(leader.dot.x).toBeCloseTo(480.0512, 4);
  expect(leader.dot.y).toBeGreaterThan(y + 4);
});

it.each(Object.entries(iconScale))("keeps %s portraits inside the board and apart at map edges", (_, scale) => {
  const size = PORTRAIT_SIZE * scale;
  // Invented projected points form a tight group at each corner.
  for (const x of [0, 1024]) {
    for (const y of [0, 1024]) {
      const players = [0, 12, 24, 36, 48].map(inset => ({
        position: { x: Math.abs(x - inset), y: Math.abs(y - inset) },
      }));
      const markers = playerMarkers(players, point => point, size);
      for (const marker of markers) {
        expect(marker.x).toBeGreaterThanOrEqual(size / 2);
        expect(marker.y).toBeGreaterThanOrEqual(size / 2);
        expect(marker.x).toBeLessThanOrEqual(1024 - size / 2);
        expect(marker.y).toBeLessThanOrEqual(1024 - size / 2);
        for (const peer of markers) {
          // Packed into a corner, icons stay whole and apart. Keeping off each other's places gives way there.
          if (peer !== marker) expect(Math.hypot(marker.x - peer.x, marker.y - peer.y)).toBeGreaterThanOrEqual(size);
        }
      }
    }
  }
  // A player alone at the edge moves in just far enough to be whole.
  const [alone] = playerMarkers([{ position: { x: 512, y: 1009 } }], point => point, size);
  expect(alone.y).toBeCloseTo(1024 - size / 2 - 8);
});

it.each([["small", 35.2], ["medium", 48], ["large", 64]] as const)(
  "draws %s icons at the prototype's size and keeps players on one spot that far apart", (icons, size) => {
    const players = ["Alto", "Briar", "Crane"].map(name => ({ ...player, player_id: name, name }));
    const { container } = render(looking({ icons }, <MapView {...props} timeline={{ ...props.timeline, players }} />));
    const centres = screen.getAllByRole("button").map(button => {
      const box = button.closest("foreignObject")!;
      expect(["x", "y", "width", "height"].map(name => Number(box.getAttribute(name))))
        .toEqual([-size / 2, -size / 2, size, size].map(number => expect.closeTo(number, 5)));
      return button.closest("g")!.getAttribute("transform")!.slice(10, -1).split(" ").map(Number);
    });
    expect(centres).toHaveLength(3);
    for (const [index, [x, y]] of centres.entries()) {
      for (const [otherX, otherY] of centres.slice(0, index)) {
        expect(Math.hypot(x - otherX, y - otherY)).toBeGreaterThan(size);
      }
    }
    // Each spread icon keeps a leader to the one shared place.
    expect(leaders(container)).toHaveLength(3);
  });

it("keeps a large icon inside the map while it glides towards the edge", () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(100);
  const { unproject } = mapProjection(getMapByName("Ascent")!, "attacker");
  const map = (y: number) => looking({ icons: "large" }, <MapView mapName="Ascent" coachTeamId="blue" hasSamples glide
    frame={{ ...emptyFrame, players: [{ ...player, position: unproject({ x: 400, y }) }] }} />);
  const { rerender } = render(map(980));
  now.mockReturnValue(116);
  rerender(map(1009));
  const place = screen.getByRole("button", { name: /^Wren/ }).closest("g")!.getAttribute("transform")!;
  expect(Number(place.slice(10, -1).split(" ")[1])).toBeCloseTo(1024 - 40);
});

it.each([{ icons: "large" }, { viewFrom: "defender" }] as const)("shows a change to %o at once during playback", look => {
  vi.spyOn(performance, "now").mockReturnValue(100);
  // Invented: two players side by side near the middle of the map, so turning it moves them only a little.
  const { unproject } = mapProjection(getMapByName("Ascent")!, "attacker");
  const players = [500, 530].map(x => ({ ...player, player_id: `${x}`, position: unproject({ x, y: 512 }) }));
  const map = (glide: boolean) =>
    <MapView mapName="Ascent" coachTeamId="blue" hasSamples glide={glide} frame={{ ...emptyFrame, players }} />;
  const places = () => screen.getAllByRole("button").map(button => button.closest("g")!.getAttribute("transform"));
  const { rerender } = render(looking({}, map(true)));
  rerender(looking(look, map(true)));
  const duringPlayback = places();
  rerender(looking(look, map(false)));
  expect(duringPlayback).toEqual(places());
});

it("writes each player's name under their icon with Nameplates on, and above it where the map ends", () => {
  const { unproject } = mapProjection(getMapByName("Ascent")!, "attacker");
  // Invented places: in the open, at the very bottom (where some spawns are) and beside the right edge.
  const players = [
    { ...player, position: unproject({ x: 500, y: 500 }) },
    { ...player, player_id: "moth", name: "Moth", alive: true, position: unproject({ x: 300, y: 1010 }) },
    { ...player, player_id: "long", name: "InventedLongName", position: unproject({ x: 1000, y: 200 }) },
    { ...player, player_id: "unnamed", name: null, position: unproject({ x: 700, y: 300 }) },
    { ...player, player_id: "square", name: "山海星光風雨雷電", position: unproject({ x: 1000, y: 800 }) },
    { ...player, player_id: "dead", name: "Elm", alive: false, position: unproject({ x: 210, y: 280 }) },
  ];
  const map = <MapView {...props} timeline={{ ...props.timeline, players }} />;
  const { container, rerender } = render(looking({}, map));
  expect(container.querySelector(".map-names")).toBeNull();

  rerender(looking({ nameplates: true }, map));
  const names = [...container.querySelectorAll<SVGTextElement>(".map-names text")];
  expect(names.map(name => name.textContent)).toEqual(["Wren", "Moth", "InventedLongName", "Unknown player", "山海星光風雨雷電"]);
  const [wren, moth, long, , square] = names.map(name => ({ x: Number(name.getAttribute("x")), y: Number(name.getAttribute("y")) }));
  expect(wren).toEqual({ x: expect.closeTo(500, 5), y: expect.closeTo(500 + 24 + 4 + 19 / 2, 5) });
  const portrait = screen.getByRole("button", { name: /^Moth/ }).closest("g")!;
  const [, portraitY] = portrait.getAttribute("transform")!.slice(10, -1).split(" ").map(Number);
  expect(moth.y).toBeCloseTo(portraitY - 24 - 4 - 19 / 2);
  // A long name moves in from the side of the map, so that even 16 of the widest letters fit.
  expect(long.x + 16 * 19 * .7 / 2).toBeCloseTo(1024);
  // Chinese characters are as wide as they are tall, with a little space between them.
  expect(square.x + 8 * 19 * 1.04 / 2).toBeCloseTo(1024);
  expect(container.querySelector(".map-names")).not.toHaveTextContent("Elm");
  rerender(looking({ nameplates: true, icons: "large" }, map));
  expect(Number(names[0].getAttribute("y"))).toBeCloseTo(500 + 32 + 4 + 19 / 2);
  // The portraits' own labels give the names to screen readers.
  expect(container.querySelector(".map-names")).toHaveAttribute("aria-hidden", "true");
});

it("shows the area names and the icon background the coach chose", () => {
  const { rerender } = render(looking({}, <MapView {...props} />));
  const map = screen.getByRole("figure", { name: "Ascent round map" });
  expect(screen.getByText("A Main")).toBeInTheDocument();
  expect(map).toHaveAttribute("data-icon-background", "light");
  rerender(looking({ areaNames: false, iconBackground: "none" }, <MapView {...props} />));
  expect(screen.queryByText("A Main")).not.toBeInTheDocument();
  expect(map).toHaveAttribute("data-icon-background", "none");
  expect(screen.getByRole("button", { name: /^Wren/ })).toBeVisible();
});

it("lets the most recent pointer or keyboard interaction choose the tooltip", async () => {
  const user = userEvent.setup();
  render(<MapView {...props} />);
  const moth = screen.getByRole("button", { name: /^Moth/ });
  await user.hover(moth);
  await user.tab();
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveFocus();
  expect(screen.getByRole("tooltip")).toHaveTextContent("Wren");
  fireEvent.pointerMove(moth);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Moth");
  await user.unhover(moth);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Wren");
});

it("names only the main areas, in short words, and keeps them apart on both sides of every map", () => {
  const { container, rerender } = render(looking({}, <MapView {...props} />));
  // As on the prototype's board.
  expect([...container.querySelectorAll(".map-areas text")].map(label => label.textContent).sort()).toEqual([
    "A Lobby", "A Main", "A Site", "Attacker Spawn", "B Lobby", "B Main", "B Site", "Defender Spawn", "Market", "Mid",
  ]);
  for (const map of snapshot.maps) {
    const sites = [...new Set(map.callouts.filter(c => c.region === "Site").map(c => `${c.superRegion} Site`))];
    for (const side of ["attacker", "defender"] as const) {
      rerender(looking({ viewFrom: side }, <MapView {...props} mapName={map.name} />));
      const labels = [...container.querySelectorAll(".map-areas text")].map(label => ({
        name: label.textContent!, x: Number(label.getAttribute("x")), y: Number(label.getAttribute("y")),
      }));
      const names = labels.map(label => label.name);
      expect(names, map.name).toEqual(expect.arrayContaining([...sites, "Attacker Spawn", "Defender Spawn"]));
      expect(labels.length, map.name).toBeLessThanOrEqual(12);
      // No two names overlap: the board's width of 11 of its 15 units a letter, and a row of text between them.
      const width = (name: string) => name.length * 11 + 10;
      for (const [index, a] of labels.entries()) {
        for (const b of labels.slice(index + 1)) {
          const apart = Math.abs(a.x - b.x) >= (width(a.name) + width(b.name)) / 2 || Math.abs(a.y - b.y) >= 28;
          expect(apart, `${map.name}, ${side}: ${a.name} and ${b.name}`).toBe(true);
        }
      }
    }
  }
});

it("keeps the area and player names readable on a small screen and at the prototype's size on a large one", () => {
  let resize: (width: number, height: number) => void = () => {};
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) {
      resize = (width, height) => callback([{ contentRect: new DOMRect(0, 0, width, height) } as ResizeObserverEntry], this);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const { container } = render(looking({ nameplates: true }, <MapView {...props} />));
  const areas = container.querySelector<SVGGElement>(".map-areas")!;
  const names = container.querySelector(".map-names")!;
  const areaSize = () => parseFloat(areas.style.getPropertyValue("--map-label-size"));
  const nameSize = () => Number(names.getAttribute("font-size"));

  // A 1280 x 800 window leaves the map about 560 pixels a side. The players' names stay 11 pixels tall there, and the
  // area names 9, as small as the board draws them.
  act(() => resize(900, 560));
  expect(areaSize() * 560 / 1024).toBeCloseTo(9, 5);
  expect(nameSize() * 560 / 1024).toBeCloseTo(11, 5);
  // On a board as big as the prototype's, they keep the prototype's 15 and 19 map units.
  act(() => resize(1024, 1100));
  expect(areaSize()).toBe(15);
  expect(nameSize()).toBe(19);
});

it("describes missing art in plain words and sends the setup command to the console", () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  vi.mocked(agentPortraitUrl).mockReturnValue(undefined);
  vi.mocked(mapImageUrl).mockReturnValue(undefined);
  const { container } = render(<MapView {...props} />);
  expect(screen.getByText("Map picture not installed yet.")).toBeVisible();
  expect(screen.getByText("Agent portraits not installed yet.")).toBeVisible();
  expect(container).not.toHaveTextContent(/npm|fetch:assets/);
  expect(info).toHaveBeenCalledWith(expect.stringContaining("npm run fetch:assets"));
  expect(container.querySelector("img, image.map-art")).toBeNull();
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveTextContent("KA");
  info.mockRestore();
});

it("omits facing arrows while moving and stopped, and pulses at the recorded planter until resolution", () => {
  const timeline = { ...props.timeline, players: [player, { ...player, at: plant, position: { x: 5100, y: -4000 } }],
    events: props.timeline.events!.map(event => event.at === plant ? { ...event, actor_position: point } : event) };
  const at = (time: string) => <MapView {...props} timeline={timeline} at={time} />;
  const { container, rerender } = render(at(first));
  // Before the first move there is no way of travel to show.
  expect(container.querySelector(".map-facing")).toBeNull();
  rerender(at("2030-01-01T12:00:02Z"));
  expect(container.querySelector(".map-facing")).toBeNull();
  expect(container.querySelector(".map-plant-wave")).toBeNull();
  rerender(at(plant));
  expect(container.querySelector(".map-facing")).toBeNull();
  const placed = mapProjection(getMapByName("Ascent")!, "attacker").project(point);
  expect(container.querySelector(".map-plant-wave")?.parentElement)
    .toHaveAttribute("transform", `translate(${placed.x} ${placed.y})`);
  rerender(at(after));
  expect(container.querySelector(".map-spike")).toBeNull();
});

it("draws each movement style's marks, and the ring in Routes grows while the last recorded place gets older", () => {
  // Invented: Wren walks east in three recorded steps, a second apart.
  const walk = [0, 1, 2].map(step => ({ ...player, at: `2030-01-01T12:00:0${step}Z`,
    previous_event_at: step ? `2030-01-01T12:00:0${step - 1}Z` : null, position: { x: 5000 + step * 300, y: -4000 } }));
  const timeline = { ...props.timeline, players: walk, events: [] };
  const map = (movement: Appearance["movement"], at: string) =>
    looking({ movement }, <MapView {...props} timeline={timeline} at={at} />);
  const { container, rerender } = render(map("smooth", "2030-01-01T12:00:01.500Z"));
  const view = screen.getByRole("figure", { name: "Ascent round map" });
  expect(view).toHaveAttribute("data-movement", "smooth");
  expect(container.querySelector(".map-facing")).toBeNull();
  expect(container.querySelector(".map-trail, .map-route")).toBeNull();
  expect(view).toHaveTextContent("Movement between recorded spots is estimated");

  rerender(map("recorded", "2030-01-01T12:00:02.500Z"));
  expect(container.querySelector(".map-facing, .map-route")).toBeNull();
  expect(container.querySelectorAll(".map-trail line")).toHaveLength(2);
  expect(view).toHaveTextContent("Players shown at their last recorded spot");

  rerender(map("routes", "2030-01-01T12:00:02.500Z"));
  expect(container.querySelector(".map-facing, .map-trail")).toBeNull();
  expect(container.querySelector(".map-route polyline")?.getAttribute("points")?.split(" ")).toHaveLength(3);
  const ring = () => Number(container.querySelector(".map-reach")!.getAttribute("r"));
  const fresh = ring();
  expect(fresh).toBeGreaterThan(PORTRAIT_SIZE / 2);
  rerender(map("routes", "2030-01-01T12:00:06Z"));
  expect(ring()).toBeGreaterThan(fresh);
  rerender(map("routes", "2030-01-01T12:00:30Z"));
  // It stops growing at one icon size wider.
  expect(ring()).toBeCloseTo(PORTRAIT_SIZE / 2 + 4 + PORTRAIT_SIZE);
  expect(view).toHaveTextContent("Rings grow while a player's last recorded spot gets older");
});

it("removes each expired trail mark when a player came back to an earlier recorded spot", () => {
  // Invented: Wren is recorded at A, B, A again and C, a second apart.
  const places = [5000, 5300, 5000, 5600];
  const walk = places.map((x, step) => ({ ...player, at: `2030-01-01T12:00:0${step}Z`,
    previous_event_at: step ? `2030-01-01T12:00:0${step - 1}Z` : null, position: { x, y: -4000 } }));
  const timeline = { ...props.timeline, players: walk, events: [] };
  const map = (at: string) => looking({ movement: "recorded" }, <MapView {...props} timeline={timeline} at={at} />);
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const { container, rerender } = render(map("2030-01-01T12:00:03Z"));
  expect(container.querySelectorAll(".map-trail circle")).toHaveLength(3);
  rerender(map("2030-01-01T12:00:07Z"));
  // A was left at 0:01, six seconds before: only B and the second A are still drawn.
  const project = mapProjection(getMapByName("Ascent")!, "attacker").project;
  expect([...container.querySelectorAll(".map-trail circle")].map(dot => Number(dot.getAttribute("cx"))))
    .toEqual([5300, 5000].map(x => project({ x, y: -4000 }).x));
  expect(errors).not.toHaveBeenCalled();
});

it("shows no age and grows no ring for a spot whose time was not recorded", async () => {
  // Invented: Replay had to give Wren's second spot a time of its own, 0:10.
  const walk = [{ ...player, at: "2030-01-01T12:00:00Z", previous_event_at: null },
    { ...player, at: "2030-01-01T12:00:10Z", previous_event_at: "2030-01-01T12:00:10Z",
      position: { x: 5300, y: -4000 } }];
  const timeline = { ...props.timeline, players: [walk[0], walk[1], { ...player, player_id: "moth", name: "Moth",
    team_id: "red", at: "2030-01-01T12:00:00Z" }], events: [] };
  const map = (movement: Appearance["movement"], at: string) =>
    looking({ movement }, <MapView {...props} timeline={timeline} at={at} />);
  const { container, rerender } = render(map("routes", "2030-01-01T12:00:14Z"));
  // Moth's spot is timed, so only Moth has a ring.
  expect(container.querySelectorAll(".map-reach")).toHaveLength(1);
  await userEvent.setup().hover(screen.getByRole("button", { name: /^Wren/ }));
  expect(screen.getByRole("tooltip")).toHaveTextContent("Last recorded spot: time not recorded");
  expect(screen.getByRole("tooltip")).not.toHaveTextContent(/\d s ago/);
  rerender(map("recorded", "2030-01-01T12:00:14Z"));
  expect(screen.getByRole("tooltip")).toHaveTextContent("Last recorded spot: time not recorded");
  // The way from the first spot is drawn steady: it has no age to fade by.
  const mark = () => container.querySelector(".map-trail g")!.getAttribute("opacity");
  const steady = mark();
  rerender(map("recorded", "2030-01-01T12:00:15Z"));
  expect(mark()).toBe(steady);
});

it("keeps missing-data notes and the estimate note on the line after the key", () => {
  const carried = { ...props.timeline, players: [player, { ...player, player_id: "moth", name: "Moth", position: null }],
    events: [] };
  render(<MapView {...props} timeline={carried} notices={<span>Invented key</span>} />);
  const caption = document.querySelector("figcaption")!;
  expect(caption.firstElementChild).toHaveTextContent("Invented key");
  // Smooth estimates the way between recorded spots, so it says so on the line. Nothing is left only for the marker.
  for (const note of ["Movement between recorded spots is estimated", "No position for Moth", "Spike carrier unknown"]) {
    expect(screen.getByText(note)).toBeVisible();
    expect(screen.getByText(note).closest(".map-note-inline")).not.toBeNull();
  }
  expect(screen.queryByRole("button", { name: "Map notes" })).toBeNull();
});

it("puts only the static explanations behind Map notes, one keyboard step away", async () => {
  const user = userEvent.setup();
  const carried = { ...props.timeline, players: [player], events: [] };
  const { rerender } = render(looking({ movement: "routes" },
    <MapView {...props} timeline={carried} notices={<span>Invented key</span>} />));
  const caption = document.querySelector("figcaption")!;
  expect(caption.firstElementChild).toHaveTextContent("Invented key");
  // The spike note is about missing data, so it stays on the line.
  expect(screen.getByText("Spike carrier unknown").closest(".map-note-inline")).not.toBeNull();
  // Routes estimates nothing; its explanation of the rings waits behind the marker.
  expect(screen.queryByText("Movement between recorded spots is estimated")).toBeNull();
  const button = screen.getByRole("button", { name: "Map notes" });
  expect(button).toHaveAccessibleDescription("Rings grow while a player's last recorded spot gets older");
  expect(button).toHaveAttribute("aria-expanded", "false");
  const card = screen.getByRole("tooltip", { hidden: true });
  expect(card).not.toHaveAttribute("data-open");

  await user.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(card).toHaveAttribute("data-open", "click");
  await user.keyboard("{Escape}");
  expect(button).toHaveAttribute("aria-expanded", "false");

  // Without a key above the map, every note stays on the line as before.
  rerender(looking({ movement: "routes" }, <MapView {...props} timeline={carried} />));
  expect(screen.queryByRole("button", { name: "Map notes" })).toBeNull();
  expect(screen.getByText("Spike carrier unknown")).toBeVisible();
  expect(screen.getByText("Rings grow while a player's last recorded spot gets older")).toBeVisible();
});

it("keeps a caller's explanations of its own marks behind Map notes with the map's", () => {
  const carried = { ...props.timeline, players: [player], events: [] };
  render(<MapView {...props} timeline={carried} notices={<span>Invented key</span>}
    explanations={["Dashed tags: invented marks placed from afar."]} />);
  const button = screen.getByRole("button", { name: "Map notes" });
  expect(button).toHaveAccessibleDescription("Dashed tags: invented marks placed from afar.");
  expect(document.querySelector("figcaption")!.firstElementChild).toHaveTextContent("Invented key");
});

it.each(["recorded", "routes"] as const)("draws a death at its recorded place at once in the %s style", movement => {
  // Invented: Wren last stood at A and the kill records the death at B, 200 map units away.
  const now = vi.spyOn(performance, "now").mockReturnValue(100);
  const view = mapProjection(getMapByName("Ascent")!, "attacker");
  const frame = (x: number, alive: boolean) => ({ ...emptyFrame, movement,
    players: [{ ...player, alive, position: view.unproject({ x, y: 400 }) }] });
  const map = (x: number, alive: boolean) =>
    <MapView mapName="Ascent" coachTeamId="blue" hasSamples glide frame={frame(x, alive)} />;
  const { rerender } = render(map(300, true));
  now.mockReturnValue(150);
  rerender(map(500, false));
  const [x] = screen.getByRole("button", { name: /^Wren.*Dead/ }).closest("g")!.getAttribute("transform")!
    .slice(10, -1).split(" ").map(Number);
  expect(x).toBeCloseTo(500);
});
