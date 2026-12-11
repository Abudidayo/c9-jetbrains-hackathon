import { expect, it } from "vitest";
import type { components } from "../api/schema";
import { indexRound } from "./frame";

type Player = components["schemas"]["PlayerSample"];

// Invented observations at unequal offsets on the same round clock.
const first: Player = { player_id: "wren", name: "Wren", team_id: "north", agent: "Sage",
  at: "2030-01-01T12:00:00.123456+01:00", previous_event_at: null, position: { x: 30, y: 10 }, alive: true,
  abilities: [{ id: "barrier_orb", charges: 2, missing: {} }], missing: {} };
const next: Player = { ...first, at: "2030-01-01T11:00:00.123464Z", position: { x: 10, y: 20 },
  agent: "Sova", abilities: [{ id: "shock_bolt", charges: 0, missing: {} }] };
const middle = "2030-01-01T11:00:00.123460Z";

function fromSamples(...players: Player[]) {
  return indexRound({ game_id: "invented-test", round_number: 1, players, events: [], missing: {} });
}

it("interpolates world positions midway between alive samples and leaves the rest discrete", () => {
  const frame = fromSamples(first, next);
  expect(frame("2030-01-01T11:00:00.123455Z").players).toEqual([]);
  expect(frame(first.at).players[0]).toBe(first);
  expect(frame(middle).players[0]).toEqual({ ...first, position: { x: 20, y: 15 } });
  expect(frame(next.at).players[0]).toBe(next);
  expect(frame("2030-01-01T11:00:01Z").players[0]).toBe(next);
});

it("holds the player until the unchanged feed event before moving", () => {
  // Invented round with two position changes and an unchanged observation at 0:10.
  const start = { ...first, at: "2030-01-01T11:00:00Z" };
  const unchanged = "2030-01-01T11:00:10Z";
  const moved = { ...next, at: "2030-01-01T11:00:20Z", previous_event_at: unchanged };
  const frame = fromSamples(start, moved);
  expect(frame(unchanged).players[0]?.position).toEqual(start.position);
  expect(frame("2030-01-01T11:00:15Z").players[0]?.position).toEqual({ x: 20, y: 15 });
  expect(frame(moved.at).players[0]?.position).toEqual(moved.position);

  for (const previous_event_at of [null, "2030-01-01T10:59:59Z"]) {
    const earlierStart = { ...moved, previous_event_at };
    expect(fromSamples(start, earlierStart)(unchanged).players[0]?.position).toEqual({ x: 20, y: 15 });
  }
});

it("interpolates toward the last player sample at a shared time", () => {
  // Invented round with an unchanged event at 0:10 and two player changes at 0:20.
  const start = { ...first, at: "2030-01-01T11:00:00Z" };
  const abilityChange = {
    ...start, at: "2030-01-01T11:00:20Z", previous_event_at: "2030-01-01T11:00:10Z",
    abilities: [{ id: "barrier_orb", charges: 1, missing: {} }],
  };
  const moved = { ...abilityChange, position: next.position };
  const frame = fromSamples(start, abilityChange, moved);

  expect(frame("2030-01-01T11:00:15Z").players[0]?.position).toEqual({ x: 20, y: 15 });
  expect(frame(moved.at).players[0]?.position).toEqual(moved.position);
  expect(frame(moved.at).players[0]?.abilities).toEqual(moved.abilities);
});

it.each([
  { description: "into a death", from: first, to: { ...next, alive: false } },
  { description: "from a death", from: { ...first, alive: false }, to: next },
  { description: "with unknown alive status", from: first, to: { ...next, alive: null } },
  { description: "into a missing position", from: first, to: { ...next, position: null } },
  { description: "from a missing position", from: { ...first, position: null }, to: next },
])("holds the latest sample $description", ({ from, to }) => {
  const frame = fromSamples(from, to);
  expect(frame(middle).players[0]).toBe(from);
  expect(frame(next.at).players[0]).toBe(to);
});
