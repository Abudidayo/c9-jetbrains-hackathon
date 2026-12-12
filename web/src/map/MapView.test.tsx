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
    game_id: "invented-test", round_number: 1, missing: {},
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
    // Raw normalized (0.533895, 0.223242), rotated clockwise 90 degrees.
    expect(Number(x)).toBeCloseTo(795.400192, 5);
    expect(Number(y)).toBeCloseTo(546.70848, 5);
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
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveAttribute("data-dead", "true");
  expect(screen.queryByRole("button", { name: /carrying the spike/i })).toBeNull();
  rerender(<MapView {...props} at="2030-01-01T12:00:05.123455Z" />);
  expect(screen.getByRole("button", { name: /Moth.*carrying the spike/i })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveAttribute("data-dead", "false");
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

it("fans coincident players out into separate pointer targets connected to the recorded spot", async () => {
  const user = userEvent.setup();
  const names = ["Alto", "Briar", "Crane", "Dove", "Elk", "Fox", "Finch", "Gull", "Hare", "Ibis"];
  const players = names.map(name => ({ ...player, player_id: name, name }));
  const { container } = render(<MapView {...props} timeline={{ ...props.timeline, players }} />);
  const anchors = container.querySelectorAll(".map-leaders line");
  expect(anchors).toHaveLength(names.length);
  const centres = [];
  for (const [index, name] of names.entries()) {
    const line = anchors[index];
    expect(Number(line.getAttribute("x1"))).toBeCloseTo(795.400192, 5);
    expect(Number(line.getAttribute("y1"))).toBeCloseTo(546.70848, 5);
    const x = Number(line.getAttribute("x2"));
    const y = Number(line.getAttribute("y2"));
    for (const centre of centres) expect(Math.hypot(x - centre.x, y - centre.y)).toBeGreaterThan(48);
    centres.push({ x, y });
    const button = screen.getByRole("button", { name: new RegExp(`^${name}`) });
    expect(button.closest("g")).toHaveAttribute("transform", `translate(${x} ${y})`);
    await user.hover(button);
    expect(screen.getByRole("tooltip")).toHaveTextContent(name);
  }
});

it("draws the portrait and its leader at the eased position during playback", () => {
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
  const { container, rerender } = render(map(49));
  expect(container.querySelectorAll(".map-leaders line")).toHaveLength(0);

  now.mockReturnValue(116);
  rerender(map(47));
  const portrait = screen.getByRole("button", { name: /^Wren/ }).closest("g")!;
  const [x, y] = portrait.getAttribute("transform")!.slice(10, -1).split(" ").map(Number);
  expect(x).toBeCloseTo(300 - 29 * (1 - Math.exp(-16 / 90)));
  expect(y).toBeCloseTo(400);
  const line = container.querySelector(".map-leaders line")!;
  expect(Number(line.getAttribute("x1"))).toBeCloseTo(300);
  expect(Number(line.getAttribute("y1"))).toBeCloseTo(400);
  expect(Number(line.getAttribute("x2"))).toBe(x);
  expect(Number(line.getAttribute("y2"))).toBe(y);
  expect(line).toHaveAttribute("stroke-dasharray", "0 48");
});

// Invented Ascent positions. Adjacent chain links are 650 cm = 46.592 SVG units.
it.each([
  { scenario: "the reported pair 600 cm apart", xs: [5000, 5600] },
  { scenario: "two coincident players and a nearby third", xs: [5000, 5000, 5391] },
  { scenario: "a chain joined by the last player in the input", xs: [5000, 6300, 5650] },
  { scenario: "a neighbouring portrait reached by a fanned pair", xs: [5000, 5000, 5725] },
])("separates $scenario around their centre, keeping each true position", ({ xs }) => {
  const players = xs.map((x, i) => ({ ...player, player_id: String(i), position: { x, y: -4000 } }));
  const { container } = render(<MapView {...props} timeline={{ ...props.timeline, players }} />);
  const lines = [...container.querySelectorAll(".map-leaders line")];
  expect(lines).toHaveLength(players.length);
  const centres: { x: number; y: number }[] = [];
  let totalX = 0;
  let totalY = 0;
  for (const [i, line] of lines.entries()) {
    const anchorX = 795.400192 + (xs[i] - 5000) * 0.00007 * 1024;
    const anchorY = 546.70848;
    expect(Number(line.getAttribute("x1"))).toBeCloseTo(anchorX, 5);
    expect(Number(line.getAttribute("y1"))).toBeCloseTo(anchorY, 5);
    totalX += anchorX;
    totalY += anchorY;
    const x = Number(line.getAttribute("x2"));
    const y = Number(line.getAttribute("y2"));
    expect(screen.getAllByRole("button")[i].closest("g")).toHaveAttribute("transform", `translate(${x} ${y})`);
    for (const other of centres) expect(Math.hypot(x - other.x, y - other.y)).toBeGreaterThanOrEqual(48);
    centres.push({ x, y });
  }
  const dots = [...container.querySelectorAll(".map-leaders circle")];
  expect(dots).toHaveLength(xs.length);
  for (const [i, dot] of dots.entries()) {
    const x = Number(dot.getAttribute("cx"));
    const y = Number(dot.getAttribute("cy"));
    expect(x).toBe(Number(lines[i].getAttribute("x1")));
    expect(y).toBe(Number(lines[i].getAttribute("y1")));
    for (const centre of centres) {
      expect(Math.hypot(centre.x - x, centre.y - y)).toBeGreaterThan(24 + Number(dot.getAttribute("r")));
    }
  }
  if (xs.length === 2) {
    expect(centres[0].x).toBeLessThan(Number(dots[0].getAttribute("cx")));
    expect(centres[1].x).toBeGreaterThan(Number(dots[1].getAttribute("cx")));
  }
  const leaders = container.querySelector(".map-leaders")!;
  for (const portrait of screen.getAllByRole("button")) {
    expect(portrait.compareDocumentPosition(leaders) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(centres.reduce((sum, p) => sum + p.x, 0)).toBeCloseTo(totalX, 5);
  expect(centres.reduce((sum, p) => sum + p.y, 0)).toBeCloseTo(totalY, 5);
});

it("keeps a lone player at Sunset attacker spawn fully on the board with a line to the recorded spot", () => {
  // Invented observation at the spawn from the public Sunset map catalog.
  const atSpawn = { ...player, position: { x: -6025, y: -400 } };
  const { container } = render(<MapView {...props} mapName="Sunset" timeline={{ ...props.timeline, players: [atSpawn] }} />);
  const line = container.querySelector(".map-leaders line");
  expect(line).not.toBeNull();
  const dot = container.querySelector(".map-leaders circle")!;
  const trueX = Number(dot.getAttribute("cx"));
  const trueY = Number(dot.getAttribute("cy"));
  expect(trueX).toBeCloseTo(480.0512, 4);
  expect(trueY).toBeCloseTo(1009.2288, 4);
  expect(Number(line!.getAttribute("x1"))).toBe(trueX);
  expect(Number(line!.getAttribute("y1"))).toBe(trueY);
  const x = Number(line!.getAttribute("x2"));
  const y = Number(line!.getAttribute("y2"));
  expect(x).toBe(trueX);
  expect(y - 24).toBeGreaterThanOrEqual(0);
  expect(y + 24).toBeLessThanOrEqual(1024);
  expect(trueY - y).toBeGreaterThan(24 + Number(dot.getAttribute("r")));
  expect(screen.getByRole("button", { name: /^Wren/ }).closest("g")).toHaveAttribute("transform", `translate(${x} ${y})`);
});

it.each(Object.entries(iconScale))("keeps %s portraits inside the board and clear of all recorded points at map edges", (_, scale) => {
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
          expect(Math.hypot(marker.x - peer.anchor.x, marker.y - peer.anchor.y)).toBeGreaterThan(size / 2 + 3);
          if (peer !== marker) expect(Math.hypot(marker.x - peer.x, marker.y - peer.y)).toBeGreaterThanOrEqual(size);
        }
      }
    }
  }
  // A player alone at the edge moves in too, clear of their own spot.
  const [alone] = playerMarkers([{ position: { x: 512, y: 1009 } }], point => point, size);
  expect(alone.y).toBeLessThanOrEqual(1024 - size / 2);
  expect(1009 - alone.y).toBeGreaterThan(size / 2 + 3);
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
    // The line from the recorded spot stops where the icon begins.
    for (const line of container.querySelectorAll(".map-leaders line")) {
      const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map(name => Number(line.getAttribute(name)));
      expect(parseFloat(line.getAttribute("stroke-dasharray")!)).toBeCloseTo(Math.hypot(x2 - x1, y2 - y1) - size / 2);
    }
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
    { ...player, player_id: "moth", name: "Moth", alive: false, position: unproject({ x: 300, y: 1010 }) },
    { ...player, player_id: "long", name: "InventedLongName", position: unproject({ x: 1000, y: 200 }) },
    { ...player, player_id: "unnamed", name: null, position: unproject({ x: 700, y: 300 }) },
    { ...player, player_id: "square", name: "山海星光風雨雷電", position: unproject({ x: 1000, y: 800 }) },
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
  expect(names.map(name => name.dataset.dead)).toEqual(["false", "true", "false", "false", "false"]);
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

it("keeps every named area at a distinct label position on both sides of every map", () => {
  const { container, rerender } = render(looking({}, <MapView {...props} />));
  for (const map of snapshot.maps) {
    for (const side of ["attacker", "defender"] as const) {
      rerender(looking({ viewFrom: side }, <MapView {...props} mapName={map.name} />));
      const labels = [...container.querySelectorAll(".map-areas text")];
      expect(labels.length, map.name).toBe(map.callouts.length);
      const points = labels.map(label => [label.getAttribute("x"), label.getAttribute("y")].join(","));
      expect(new Set(points).size, map.name).toBe(points.length);
      if (map.name === "Pearl") {
        const club = screen.getByText("B Club");
        const shops = screen.getByText("Mid Shops");
        expect(Math.abs(Number(club.getAttribute("y")) - Number(shops.getAttribute("y")))).toBeGreaterThan(20);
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

  // A 1280 x 800 window leaves the map about 560 pixels a side. The names stay 11 pixels tall there.
  act(() => resize(900, 560));
  expect(areaSize() * 560 / 1024).toBeCloseTo(11, 5);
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
  expect(container.querySelector("img, image")).toBeNull();
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveTextContent("KA");
  info.mockRestore();
});
