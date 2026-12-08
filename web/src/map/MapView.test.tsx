import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { MapView } from "./MapView";
import type { MapLayer, MapViewProps } from "./MapView";
import { indexRound } from "./frame";

// Invented round. The world point has a hand-computed answer on Ascent in the archive.
const point = { x: 5000, y: -4000 };
const first = "2030-01-01T12:00:00Z";
const plant = "2030-01-01T12:00:05.123456Z";
const after = "2030-01-01T12:00:10Z";
const player = { player_id: "wren", team_id: "blue", name: "Wren", agent: "KAY/O",
  at: first, position: point, alive: true, abilities: [], missing: {} };
const props: MapViewProps = {
  mapName: " Ascent ", coachTeamId: "blue", at: first,
  timeline: {
    game_id: "invented-test", round_number: 1, missing: {},
    players: [
      player,
      { ...player, player_id: "moth", team_id: "red", name: "Moth", agent: "Sage" },
      { ...player, at: plant, alive: false, position: { x: 4100, y: -3000 } },
    ],
    events: [
      { kind: "spike", at: first, action: "player-started-plantBomb", player_id: "moth", missing: {} },
      { kind: "spike", at: plant, action: "player-completed-plantBomb", player_id: "moth", missing: {} },
      { kind: "spike", at: after, action: "player-completed-explodeBomb", player_id: null, missing: {} },
    ],
  },
};

afterEach(cleanup);

it("puts each face and both layer slots on the same rotated map", () => {
  const dot: MapLayer = ({ project }) => {
    const { x, y } = project(point);
    return <circle cx={x} cy={y} r="2" />;
  };
  const { container, rerender } = render(<MapView {...props} underlay={dot}>{dot}</MapView>);
  const board = screen.getByRole("group", { name: "Ascent map" });
  expect(board).toHaveAttribute("preserveAspectRatio", "xMidYMid meet");
  expect(board).toHaveAttribute("viewBox", "0 0 1024 1024");
  expect(screen.getByText("A Main")).toBeInTheDocument();
  const dots = container.querySelectorAll("circle");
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
  rerender(<MapView {...props} side="defender" />);
  expect(wren).toHaveAttribute("data-team", "coach");
  expect(wren.closest("g")?.getAttribute("transform")).not.toContain(dots[0].getAttribute("cx"));
});

it("shows recorded states when scrubbing forward and back, including the precise plant time", () => {
  const { rerender } = render(<MapView {...props} at={after} />);
  expect(screen.getByText("Spike exploded")).toBeInTheDocument();
  rerender(<MapView {...props} at="2030-01-01T13:00:05.123456+01:00" />);
  expect(screen.getByText("Spike planted - position unavailable")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveAttribute("data-dead", "true");
  expect(screen.queryByRole("button", { name: /carrying the spike/i })).toBeNull();
  rerender(<MapView {...props} at="2030-01-01T12:00:05.123455Z" />);
  expect(screen.getByRole("button", { name: /Moth.*carrying the spike/i })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /^Wren/ })).toHaveAttribute("data-dead", "false");
  rerender(<MapView {...props} at="2030-01-01T11:59:59Z" />);
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  expect(screen.getByText("No player positions recorded by this time.")).toBeInTheDocument();
});

it("shows the name, agent and missing weapon by pointer and keyboard, with a portrait fallback", async () => {
  const user = userEvent.setup();
  render(<MapView {...props} />);
  const marker = screen.getByRole("button", { name: /^Wren/ });
  expect(marker.querySelector("img")).toHaveAttribute("src", expect.stringContaining("media.valorant-api.com"));
  fireEvent.error(marker.querySelector("img")!);
  expect(marker.querySelector("img")).toBeNull();
  await user.hover(marker);
  expect(screen.getByRole("tooltip")).toHaveTextContent("WrenKAY/OWeapon unavailable");
  await user.unhover(marker);
  expect(screen.queryByRole("tooltip")).toBeNull();
  await user.tab();
  expect(marker).toHaveFocus();
  expect(screen.getByRole("tooltip")).toHaveTextContent("Weapon unavailable");
});

it("keeps unavailable positions, maps and streams explicit", () => {
  const { rerender } = render(<MapView {...props} mapName={null} />);
  expect(screen.getByText("Map name unavailable.")).toBeInTheDocument();
  rerender(<MapView {...props} timeline={{ ...props.timeline, players: [ { ...player, position: null } ] }} />);
  expect(screen.getByText("Position unavailable for Wren")).toBeInTheDocument();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  rerender(<MapView {...props} timeline={{ ...props.timeline, players: null, events: null, missing: { players: "Player stream unavailable." } }} />);
  expect(screen.getByText("Player stream unavailable.")).toBeInTheDocument();
  expect(screen.getByText("Spike carrier unavailable")).toBeInTheDocument();
  rerender(<MapView {...props} showPlayers={false}>{() => <text>Invented cast</text>}</MapView>);
  expect(screen.getByText("Invented cast")).toBeInTheDocument();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
});

it("clears the carrier at a recorded death, and ignores an incomplete defuse", () => {
  const frame = indexRound({ ...props.timeline, events: [
    { kind: "spike", at: first, action: "player-completed-pickupBomb", player_id: "wren", missing: {} },
    { kind: "kill", at: plant, killer_id: "moth", victim_id: "wren" },
    { kind: "spike", at: after, action: "player-started-defuseBomb", player_id: "moth", missing: {} },
  ] });
  expect(frame(first).spike).toEqual({ kind: "carried", playerId: "wren" });
  expect(frame(after).spike).toEqual({ kind: "dropped" });
});
