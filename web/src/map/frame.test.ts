import { expect, it } from "vitest";
import type { components } from "../api/schema";
import { indexRound } from "./frame";

type Player = components["schemas"]["PlayerSample"];

// Invented observations at unequal offsets on the same round clock.
const first: Player = { player_id: "wren", name: "Wren", team_id: "north", agent: "Sage",
  at: "2030-01-01T12:00:00.123456+01:00", position: { x: 30, y: 10 }, alive: true,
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
