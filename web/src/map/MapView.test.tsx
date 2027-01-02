import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { MapView } from "./MapView";
import type { MapLayer, MapViewProps } from "./MapView";
import { agentPortraitUrl, gunPictureUrl, mapImageUrl } from "./mapImages";
import snapshot from "./data/map-metadata.json";
import { AppearanceContext, defaultAppearance, iconScale } from "./appearance";
import type { Appearance } from "./appearance";
import { playerMarkers, PORTRAIT_SIZE } from "./layout";
import { emptyFrame, indexRound } from "./frame";
import { getMapByName } from "./catalog";
import { mapProjection } from "./projection";

vi.mock(import("./mapImages"), async importActual => {
  const actual = await importActual();
  return { ...actual, agentPortraitUrl: vi.fn(actual.agentPortraitUrl), mapImageUrl: vi.fn(actual.mapImageUrl),
    gunPictureUrl: vi.fn(actual.gunPictureUrl) };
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
    game_id: "invented-test", round_number: 1, missing: {}, alive: [], star_uses: [],
    players: [
      player,
      { ...player, player_id: "moth", team_id: "red", name: "Moth", agent: "Sage", weapon: null, position: { x: 0, y: -2000 } },
      { ...player, at: plant, alive: false, position: { x: 4100, y: -3000 } },
    ],
    events: [
      { kind: "spike", time_recorded: true, at: first, action: "player-started-plantBomb", player_id: "moth", site_status: "not_a_plant", missing: {} },
      { kind: "spike", time_recorded: true, at: plant, action: "player-completed-plantBomb", player_id: "moth", site_status: "no_position", missing: { site: "The planter's position was not recorded." } },
      { kind: "spike", time_recorded: true, at: after, action: "player-completed-explodeBomb", player_id: null, site_status: "not_a_plant", missing: {} },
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
    // Raw normalized (0.533895, 0.223242), turned a quarter clockwise so Ascent's spawns are top and bottom.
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
  expect(screen.getByText("No positions yet")).toBeInTheDocument();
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
  expect(screen.getByRole("tooltip")).toHaveTextContent("WrenKAY/OHealth not recordedVandal");
  await user.unhover(marker);
  expect(screen.queryByRole("tooltip")).toBeNull();
  await user.tab();
  expect(marker).toHaveFocus();
  expect(marker).toHaveAccessibleName("Wren, KAY/O, Vandal, Health not recorded");
  expect(screen.getByRole("tooltip")).toHaveTextContent("Vandal");
  await user.hover(screen.getByRole("button", { name: /^Moth, Sage, Weapon unavailable/ }));
  expect(screen.getByRole("tooltip")).toHaveTextContent("MothSageHealth not recordedWeapon unavailable");
});

it("closes the card of a focused face that goes with its round, and gives the next round's face the focus back", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<><MapView {...props} /><button>Elsewhere</button></>);
  const show = (players: typeof props.timeline.players) =>
    rerender(<><MapView {...props} timeline={{ ...props.timeline, players }} /><button>Elsewhere</button></>);
  await user.tab();
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveFocus();
  expect(screen.getByRole("tooltip")).toBeInTheDocument();
  // The next round is being read: no faces. Then the same player is on the map again.
  show([]);
  expect(screen.queryByRole("tooltip")).toBeNull();
  show(props.timeline.players);
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveFocus();
  expect(screen.getByRole("tooltip")).toHaveTextContent("Wren");
  // A focus that went elsewhere while the round was read stays there.
  show([]);
  await user.click(screen.getByRole("button", { name: "Elsewhere" }));
  show(props.timeline.players);
  expect(screen.getByRole("button", { name: "Elsewhere" })).toHaveFocus();
  expect(screen.queryByRole("tooltip")).toBeNull();
});

it("keeps unavailable positions, maps and streams explicit", () => {
  const { rerender } = render(<MapView {...props} mapName={null} />);
  expect(screen.getByText("Map not recorded")).toBeInTheDocument();
  rerender(<MapView {...props} timeline={{ ...props.timeline, players: [ { ...player, position: null } ] }} />);
  expect(screen.getByText("No position for Wren")).toBeInTheDocument();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  rerender(<MapView {...props} timeline={{ ...props.timeline, players: null, events: null, missing: { players: "No timed player observations were recorded for this round." } }} />);
  expect(screen.getByText("No positions recorded")).toBeInTheDocument();
  expect(screen.queryByText(/timed player observations/i)).toBeNull();
  rerender(<MapView {...props} timeline={{ ...props.timeline, players: [] }} />);
  expect(screen.getByText("No positions recorded")).toBeInTheDocument();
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
  expect(screen.getByRole("tooltip")).toHaveTextContent("Alive or dead unknown");
  expect(screen.getByRole("tooltip")).not.toHaveTextContent(unknown.agent);
});

it("clears the carrier at a recorded death, and ignores an incomplete defuse", () => {
  const frame = indexRound({ ...props.timeline, events: [
    { kind: "spike", time_recorded: true, at: first, action: "player-completed-pickupBomb", player_id: "wren", site_status: "not_a_plant", missing: {} },
    { kind: "kill", time_recorded: true, at: plant, killer_id: "moth", victim_id: "wren" },
    { kind: "spike", time_recorded: true, at: after, action: "player-started-defuseBomb", player_id: "moth", site_status: "not_a_plant", missing: {} },
  ] });
  expect(frame(first).spike).toEqual({ kind: "carried", playerId: "wren" });
  expect(frame(after).spike).toEqual({ kind: "dropped" });
});

const placeOf = (button: HTMLElement) =>
  button.closest("g")!.getAttribute("transform")!.slice(10, -1).split(" ").map(Number);

it("draws players on one spot exactly there, overlapping, the hovered one on top and still named", async () => {
  const user = userEvent.setup();
  const names = ["Alto", "Briar", "Crane", "Dove", "Elk"];
  const players = names.map(name => ({ ...player, player_id: name, name }));
  const { container } = render(<MapView {...props} timeline={{ ...props.timeline, players }} />);
  for (const name of names) {
    const [x, y] = placeOf(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
    expect(x).toBeCloseTo(795.400192, 5);
    expect(y).toBeCloseTo(546.70848, 5);
  }
  // No face is moved aside, so there is nothing to lead back to a place.
  expect(container.querySelector(".map-leaders")).toBeNull();
  expect(container.querySelector(".map-player-top")).toBeNull();

  await user.hover(screen.getByRole("button", { name: /^Alto/ }));
  expect(screen.getByRole("tooltip")).toHaveTextContent("Alto");
  // A copy of the hovered face is drawn last, over the others, and is neither a control nor read out.
  const faces = [...container.querySelectorAll(".map-board > g")].filter(group => group.querySelector(".map-player"));
  const top = faces.at(-1)!;
  expect(faces).toHaveLength(names.length + 1);
  expect(top).toHaveClass("map-player-top");
  expect(top).toHaveAttribute("aria-hidden", "true");
  expect(top.querySelector("button")).toHaveAttribute("inert");
  expect(top.querySelector("button")).toHaveAccessibleName(/^Alto/);
  expect(screen.getAllByRole("button", { name: /^Alto/ })).toHaveLength(1);
});

it.each(["smooth", "recorded", "routes"] as const)("keeps every face exactly on its player's place in the %s style", movement => {
  vi.spyOn(performance, "now").mockReturnValue(100);
  const view = mapProjection(getMapByName("Ascent")!, "attacker");
  // Invented: two players 10 map units apart, closer than a face is wide.
  const players = [300, 310].map((x, index) => ({ ...player, player_id: `p${index}`, name: `P${index}`,
    position: view.unproject({ x, y: 400 }) }));
  render(looking({ movement }, <MapView mapName="Ascent" coachTeamId="blue" hasSamples glide
    frame={{ ...emptyFrame, movement, players }} />));
  for (const [index, x] of [300, 310].entries()) {
    const [shownX, shownY] = placeOf(screen.getByRole("button", { name: new RegExp(`^P${index}`) }));
    expect(shownX).toBeCloseTo(x);
    expect(shownY).toBeCloseTo(400);
  }
});

it("puts each player's marker on their projected place, with no spreading", () => {
  // Invented Ascent positions 600 cm apart, and two players on one spot.
  const players = [5000, 5600, 5000].map((x, i) => ({ ...player, player_id: String(i), position: { x, y: -4000 } }));
  const view = mapProjection(getMapByName("Ascent")!, "attacker");
  const markers = playerMarkers(players, view.project);
  expect(markers.map(({ x, y }) => ({ x, y }))).toEqual(players.map(({ position }) => {
    const { x, y } = view.project(position);
    return { x: expect.closeTo(x, 9), y: expect.closeTo(y, 9) };
  }));
  // A player with no recorded place has no marker.
  expect(playerMarkers([{ position: null }], view.project)).toEqual([]);
});

it("draws a player at the edge of the map exactly on their place, with the face whole", () => {
  const atSpawn = { ...player, position: { x: -6025, y: -400 } };
  const { container } = render(<MapView {...props} mapName="Sunset" timeline={{ ...props.timeline, players: [atSpawn] }} />);
  const [x, y] = placeOf(screen.getByRole("button", { name: /^Wren/ }));
  const place = mapProjection(getMapByName("Sunset")!, "attacker").project(atSpawn.position);
  expect(x).toBeCloseTo(place.x, 6);
  expect(y).toBeCloseTo(place.y, 6);
  // The whole map lets a face at its edge show whole rather than cut off.
  expect(container.querySelector(".map-board")).toHaveAttribute("overflow", "visible");
});

it.each([["small", 36], ["medium", 48], ["large", 62.4]] as const)(
  "draws %s icons big enough to see on the whole map", (icons, size) => {
    expect(PORTRAIT_SIZE * iconScale[icons]).toBeCloseTo(size);
    const players = ["Alto", "Briar", "Crane"].map(name => ({ ...player, player_id: name, name }));
    render(looking({ icons }, <MapView {...props} timeline={{ ...props.timeline, players }} />));
    const centres = screen.getAllByRole("button").map(button => {
      const box = button.closest("foreignObject")!;
      expect(["x", "y", "width", "height"].map(name => Number(box.getAttribute(name))))
        .toEqual([-size / 2, -size / 2, size, size].map(number => expect.closeTo(number, 5)));
      return placeOf(button);
    });
    // All three on their one shared place.
    expect(new Set(centres.map(centre => centre.join(" ")))).toHaveLength(1);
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
  expect(wren.x).toBeCloseTo(500);
  expect(wren.y).toBeGreaterThan(500 + 24);
  const portrait = screen.getByRole("button", { name: /^Moth/ }).closest("g")!;
  const [, portraitY] = portrait.getAttribute("transform")!.slice(10, -1).split(" ").map(Number);
  expect(moth.y).toBeLessThan(portraitY - 24);
  // A long name moves in from the side of the map, so that even 16 of the widest letters fit.
  expect(long.x + 16 * 19 * .7 / 2).toBeLessThanOrEqual(1024);
  // Chinese characters are as wide as they are tall, with a little space between them.
  expect(square.x + 8 * 19 * 1.04 / 2).toBeLessThanOrEqual(1024);
  expect(container.querySelector(".map-names")).not.toHaveTextContent("Elm");
  rerender(looking({ nameplates: true, icons: "large" }, map));
  expect(Number(container.querySelector(".map-names text")?.getAttribute("y"))).toBeGreaterThan(wren.y);
  // The portraits' own labels give the names to screen readers.
  expect(container.querySelector(".map-names")).toHaveAttribute("aria-hidden", "true");
});

it("shows the area names and the icon background the coach chose", () => {
  const { rerender } = render(looking({}, <MapView {...props} />));
  const map = screen.getByRole("figure", { name: "Ascent round map" });
  expect(screen.getByText("A Main")).toBeInTheDocument();
  expect(map).toHaveAttribute("data-icon-background", "light");
  rerender(looking({ callouts: "off", iconBackground: "none" }, <MapView {...props} />));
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
  // As on the prototype's board: the sites are named by their letter alone, drawn larger.
  expect([...container.querySelectorAll(".map-areas text")].map(label => label.textContent).sort()).toEqual([
    "A", "A Lobby", "A Main", "Attacker Spawn", "B", "B Lobby", "B Main", "Defender Spawn", "Market", "Mid",
  ]);
  expect([...container.querySelectorAll(".map-site-letter")].map(label => label.textContent).sort()).toEqual(["A", "B"]);
  for (const map of snapshot.maps) {
    const sites = [...new Set(map.callouts.filter(c => c.region === "Site").map(c => c.superRegion))];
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

  // A 1280 x 800 window leaves the map about 560 pixels a side. The players' names and the area names stay 11 pixels
  // tall there, as small as the board draws them.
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
  expect(screen.getByText("Map picture missing")).toBeVisible();
  expect(screen.getByText("Agent pictures missing")).toBeVisible();
  expect(container).not.toHaveTextContent(/npm|fetch:assets/);
  expect(info).toHaveBeenCalledWith(expect.stringContaining("npm run fetch:assets"));
  expect(container.querySelector("img, image.map-art")).toBeNull();
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveTextContent("KA");
  info.mockRestore();
});

it("draws no arrow for a walk too slow to tell, and pulses at the recorded planter until resolution", () => {
  const timeline = { ...props.timeline, players: [player, { ...player, at: plant, position: { x: 5100, y: -4000 } }],
    events: props.timeline.events!.map(event => event.kind === "spike" && event.at === plant
      ? { ...event, actor_position: point, site_status: "far_from_a_site" as const, missing: { site: "The planter was too far from any site." } }
      : event) };
  const at = (time: string) => <MapView {...props} timeline={timeline} at={time} />;
  const { container, rerender } = render(at(first));
  // Before the first move there is no way of travel to show. After it, Wren covers 1 m in 5 s: too slow for an arrow.
  expect(container.querySelector(".map-facing")).toBeNull();
  rerender(at("2030-01-01T12:00:02Z"));
  expect(container.querySelector(".map-facing")).toBeNull();
  expect(container.querySelector(".map-plant-wave")).toBeNull();
  rerender(at(plant));
  expect(container.querySelector(".map-facing")).toBeNull();
  expect(screen.getByText("Spike planted where the planter stood")).toBeVisible();
  expect(screen.getByRole("img", { name: "Planter position at plant" })).toBeInTheDocument();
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
  // Walking east at 3 m/s, the arrow on Wren's face points the way the cone does: along the way to the next place.
  const { project } = mapProjection(getMapByName("Ascent")!, "attacker");
  const [from, to] = [project({ x: 5000, y: -4000 }), project({ x: 5300, y: -4000 })];
  const arrow = container.querySelector(".map-facing")!;
  expect(arrow).toHaveAttribute("data-team", "coach");
  expect(Number(arrow.getAttribute("transform")!.slice(7, -1)))
    .toBeCloseTo(Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI);
  expect(container.querySelector(".map-trail, .map-route")).toBeNull();
  expect(view).toHaveTextContent("Movement estimated between recorded spots");
  // Standing on the last place, there is no way of travel and no arrow.
  rerender(map("smooth", "2030-01-01T12:00:04Z"));
  expect(container.querySelector(".map-facing")).toBeNull();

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
  // Smooth estimates the way between recorded spots, so it says so on the line. Only what the arrows mean waits behind
  // the marker.
  for (const note of ["Movement estimated between recorded spots", "No position for Moth", "Spike carrier unknown"]) {
    expect(screen.getByText(note)).toBeVisible();
    expect(screen.getByText(note).closest(".map-note-inline")).not.toBeNull();
  }
  expect(screen.getByRole("button", { name: "Map notes" }))
    .toHaveAccessibleDescription("Arrow on a face: the way the player is moving, not where they look");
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
  expect(screen.queryByText("Movement estimated between recorded spots")).toBeNull();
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
  expect(button).toHaveAccessibleDescription(/Dashed tags: invented marks placed from afar\.$/);
  expect(document.querySelector("figcaption")!.firstElementChild).toHaveTextContent("Invented key");
});

it("puts the key's drawn entries, the estimate and the spike into a slot, and keeps only what is missing above", () => {
  // The art is installed, so the only thing missing is Moth's position, on a fresh clone too.
  vi.mocked(agentPortraitUrl).mockReturnValue("/game-assets/invented-agent.png");
  vi.mocked(mapImageUrl).mockReturnValue("/game-assets/invented-map.png");
  const slot = document.createElement("ul");
  document.body.append(slot);
  const carried = { ...props.timeline, players: [player, { ...player, player_id: "moth", name: "Moth", position: null }],
    events: [] };
  const keyEntries = [{ id: "invented", sample: <circle r="4" />, label: "Invented mark", title: "Where an invented mark is." }];
  const { rerender } = render(<MapView {...props} timeline={carried} notices={<span>Not in the key</span>}
    explanations={["Not in the key either."]} keyEntries={keyEntries} keySlot={{ element: slot }} />);
  expect(document.querySelector("figcaption")).toHaveTextContent(/^No position for Moth$/);
  expect(screen.queryByRole("button", { name: "Map notes" })).toBeNull();
  expect([...slot.children].map(item => item.textContent)).toEqual(["Invented mark", "Health left",
    "Estimated movement", "Spike carrier unknown"]);
  expect(within(slot).queryByText("Way of travel")).toBeNull();
  // Each entry is a small drawing of the mark with a few words, and the longer fact is on hover.
  expect(slot.children[0].querySelector("svg.map-key-sample circle")).toBeInTheDocument();
  expect(slot.children[0]).toHaveAttribute("title", "Where an invented mark is.");
  expect(slot.children[1]).toHaveAttribute("title",
    "The bright part of the ring is the health left, out of 100. A whole, dimmer ring: health not recorded.");
  expect(slot.children[2]).toHaveAttribute("title", "Movement estimated between recorded spots");
  // The carrier's badge and the arrow appear when there is a carrier and a recorded move.
  const walk = [0, 1, 2].map(step => ({ ...player, at: `2030-01-01T12:00:0${step}Z`,
    previous_event_at: step ? `2030-01-01T12:00:0${step - 1}Z` : null, position: { x: 5000 + step * 300, y: -4000 } }));
  const moving = { ...carried, players: walk, events: [{ kind: "spike" as const, action: "player-started-plantBomb",
    player_id: "wren", time_recorded: true, at: first, site_status: "not_a_plant" as const, missing: {} }] };
  rerender(<MapView {...props} at="2030-01-01T12:00:01.500Z" timeline={moving} keySlot={{ element: slot }} />);
  expect(document.querySelector(".map-carrier")).toBeInTheDocument();
  expect(within(slot).getByText("Wren has the spike")).toBeVisible();
  expect(within(slot).getByText("Moving this way").closest("li"))
    .toHaveAttribute("title", "The way the player is moving, not where they look");

  // While the slot is not on screen, the notes are nowhere: still not above the map.
  rerender(<MapView {...props} timeline={carried} keySlot={{ element: null }} />);
  expect(slot).toBeEmptyDOMElement();
  expect(screen.queryByText("Spike carrier unknown")).toBeNull();
  slot.remove();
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

it("rings each living face in its team's colour, bright for its health, and never shows unknown health as empty", () => {
  const timeline = { ...props.timeline, players: [{ ...player, health: 50 }, { ...props.timeline.players![1], health: null }] };
  const { container } = render(<MapView {...props} timeline={timeline} />);
  const rings = [...container.querySelectorAll<SVGGElement>(".map-ring")];
  expect(rings.map((ring) => ring.dataset.team)).toEqual(["coach", "opponent"]);
  // Wren has 50 health: half of the ring is bright, starting at the top.
  const health = rings[0].querySelector(".map-ring-health")!;
  const [lit, around] = health.getAttribute("stroke-dasharray")!.split(" ").map(Number);
  expect(lit / around).toBeCloseTo(0.5);
  expect(health).toHaveAttribute("transform", "rotate(-90)");
  // Moth's health was not recorded: the whole ring shows in the team's colour, never an empty ring that reads as 0.
  expect(rings[1].querySelector(".map-ring-health")).toBeNull();
  expect(rings[1].querySelector(".map-ring-track")).toHaveAttribute("data-full", "true");
  // The ring is colour alone, so each face also says its health in words.
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveAccessibleName(/, 50 HP/);
  expect(screen.getByRole("button", { name: /^Moth/ })).toHaveAccessibleName(/, Health not recorded/);
});

it("draws no ring around a dead player's face", () => {
  const { container } = render(<MapView {...props} at={after} />);
  const dead = screen.getByRole("button", { name: /^Wren.*Dead/ });
  expect(dead.closest("g")!.querySelector(".map-ring")).toBeNull();
  expect(container.querySelectorAll(".map-ring")).toHaveLength(1);
});

it("says in the card and the face's label what a player holds, their health and what they are doing", async () => {
  const user = userEvent.setup();
  vi.mocked(gunPictureUrl).mockImplementation(name => name === "Vandal" ? "/game-assets/invented-gun.png" : undefined);
  // Invented: Wren at 72 health, who just used an ability and started a plant, as the caller says.
  const players = [{ ...player, health: 72 }, props.timeline.players![1]];
  const doing = new Map([["wren", [
    { key: "plant", text: "Planting", icon: <svg data-testid="invented-spike" /> },
    { key: "cast", text: "Used Invented Smoke", icon: <img alt="" src="/game-assets/invented-ability.png" /> },
  ]]]);
  const { container } = render(<MapView {...props} timeline={{ ...props.timeline, players }} doing={doing} />);
  const wren = screen.getByRole("button", { name: /^Wren/ });
  expect(wren).toHaveAccessibleName("Wren, KAY/O, Vandal, 72 HP, Planting, Used Invented Smoke");
  await user.hover(wren);
  const card = screen.getByRole("tooltip");
  expect([...card.querySelectorAll("p")].map(line => line.textContent))
    .toEqual(["WrenKAY/O72 HP", "Vandal", "Planting", "Used Invented Smoke"]);
  const line = (text: string) => within(card).getByText(text).closest("p")!;
  expect(line("Vandal").querySelector("img")).toHaveAttribute("src", "/game-assets/invented-gun.png");
  expect(line("Planting").querySelector("[data-testid=invented-spike]")).not.toBeNull();
  // The card is beside the face, not in the map's corner, and takes no pointer.
  expect(container.querySelector(".map-tip")).toBeNull();
  expect(card).toHaveClass("map-card");
  // A weapon or health not recorded is said to be missing. Moth carries the spike.
  await user.hover(screen.getByRole("button", { name: /^Moth/ }));
  expect([...screen.getByRole("tooltip").querySelectorAll("p")].map(line => line.textContent))
    .toEqual(["MothSageHealth not recorded", "Weapon unavailable", "Carrying the spike"]);
  expect(screen.getByRole("tooltip").querySelector("img")).toBeNull();
});

it("says a dead player is dead, holding nothing", async () => {
  const user = userEvent.setup();
  render(<MapView {...props} at={after} />);
  const dead = screen.getByRole("button", { name: /^Wren/ });
  expect(dead).toHaveAccessibleName("Wren, KAY/O, Dead");
  await user.hover(dead);
  expect([...screen.getByRole("tooltip").querySelectorAll("p")].map(line => line.textContent)).toEqual(["WrenKAY/O", "Dead"]);
});
