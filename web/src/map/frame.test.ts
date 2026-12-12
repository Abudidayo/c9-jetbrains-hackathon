import { expect, it } from "vitest";
import type { components } from "../api/schema";
import lateMove from "./fixtures/invented-late-move.json";
import { indexRound } from "./frame";

type Player = components["schemas"]["PlayerSample"];
type Cast = components["schemas"]["Cast"];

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

it("holds the reported position until a move arriving late at 0:20", () => {
  // These are the position and clock fields returned by the service for the invented late move.
  const frame = fromSamples(...lateMove.map(sample => ({ ...first, ...sample })));
  expect(frame("2026-01-01T12:00:24.999999Z").players[0].position).toEqual({ x: 20, y: 40 });
  expect(frame("2026-01-01T12:00:25Z").players[0].position).toEqual({ x: 50, y: 40 });
});

it("updates a kill-only player's status on a later death and shows a victim from the kill until their first sample", () => {
  const at = (s: number) => `2030-01-01T12:00:0${s}Z`;
  const kill = (s: number, killer_id: string, victim_id: string) => ({
    kind: "kill" as const, at: at(s), time_recorded: true, killer_id, victim_id,
  });
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, missing: {},
    players: [{ ...first, at: at(3) }],
    roster: [
      { player_id: "fern", name: "Fern", team_id: "south", missing: {} },
      { player_id: "wren", name: "Wren", team_id: "north", missing: {} },
      { player_id: "moth", name: "Moth", team_id: null, missing: {} },
    ],
    events: [kill(1, "fern", "wren"), kill(2, "moth", "fern"), kill(3, "fern", "moth")],
  });
  const status = (s: number) => frame(at(s)).players.map(p => [p.player_id, p.alive]);
  expect(status(1)).toEqual([["wren", false], ["fern", null]]);
  expect(status(2)).toEqual([["wren", false], ["fern", false]]);
  expect(status(3)).toEqual(expect.arrayContaining([["fern", false], ["wren", true]]));
  expect(status(3)).toHaveLength(2);
});

it("shows a kill victim until their first sample takes over, including at its exact time", () => {
  const killed = "2030-01-01T12:00:01Z";
  const recorded = "2030-01-01T12:00:03Z";
  const sample = { ...first, at: recorded };
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, missing: {}, players: [sample],
    roster: [{ player_id: sample.player_id, name: "Wren", team_id: "north", missing: {} }],
    events: [killed, recorded].map(at => ({ kind: "kill", at, time_recorded: true, killer_id: "fern", victim_id: sample.player_id })),
  });
  expect(frame("2030-01-01T12:00:00Z").players).toEqual([]);
  for (const at of [killed, "2030-01-01T12:00:02.999999Z"]) {
    expect(frame(at).players).toMatchObject([{ name: "Wren", team_id: "north", alive: false, position: null, agent: null, abilities: null }]);
  }
  expect(frame(recorded).players).toEqual([sample]);
});

it("shows a spike carrier and a caster from their event until their first sample", () => {
  const at = (s: number) => `2030-01-01T12:00:0${s}Z`;
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, missing: {},
    players: [{ ...first, at: at(3) }],
    roster: [
      { player_id: "wren", name: "Wren", team_id: "north", missing: {} },
      { player_id: "kite", name: "Kite", team_id: "north", missing: {} },
    ],
    events: [
      { kind: "spike", at: at(1), time_recorded: true, action: "player-completed-pickupBomb", player_id: "kite",
        missing: {} },
      { kind: "cast", at: at(2), time_recorded: true, player_id: "wren", ability_id: "barrier_orb", charges_left: 1,
        cast_position: null, position_source: null, missing: {} },
    ],
  });
  expect(frame(at(1)).spike).toEqual({ kind: "carried", playerId: "kite" });
  expect(frame(at(1)).players).toMatchObject([{ player_id: "kite", name: "Kite", team_id: "north", alive: null, position: null }]);
  const status = (s: number) => frame(at(s)).players.map(p => [p.player_id, p.alive, p.position]).sort();
  expect(status(2)).toEqual([["kite", null, null], ["wren", null, null]]);
  expect(status(3)).toEqual([["kite", null, null], ["wren", true, first.position]]);
});

it("shows a caster's recorded charges from their casts until their first sample", () => {
  const at = (s: number) => `2030-01-01T12:00:0${s}Z`;
  const cast = (s: number, ability_id: string, charges_left: number | null) => ({
    kind: "cast" as const, at: at(s), time_recorded: true, player_id: "wren", ability_id, charges_left,
    cast_position: null, position_source: null, missing: {},
  });
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, missing: {},
    players: [{ ...first, at: at(6) }],
    roster: [{ player_id: "wren", name: "Wren", team_id: "north", missing: {} }],
    events: [
      cast(1, "barrier_orb", null),
      cast(2, "barrier_orb", 1),
      cast(3, "slow_orb", 0),
      cast(4, "barrier_orb", 0),
      { kind: "kill", at: at(5), time_recorded: true, killer_id: "fern", victim_id: "wren" },
    ],
  });
  const wren = (s: number) => frame(at(s)).players.find(player => player.player_id === "wren");
  const orb = (charges: number) => ({ id: "barrier_orb", charges, missing: {} });
  const slow = { id: "slow_orb", charges: 0, missing: {} };
  expect(wren(1)).toMatchObject({ abilities: null, missing: { abilities: "No record of this player yet in this round." } });
  expect(wren(2)?.abilities).toEqual([orb(1)]);
  expect(wren(2)?.missing.abilities).toBeUndefined();
  expect(wren(3)?.abilities).toEqual([orb(1), slow]);
  expect(wren(4)).toMatchObject({ alive: null, abilities: [orb(0), slow] });
  expect(wren(5)).toMatchObject({ alive: false, abilities: [orb(0), slow] });
  expect(wren(6)).toEqual({ ...first, at: at(6) });
});

it("makes a caster's charges unknown when a later cast doesn't give them, until the next count", () => {
  const at = (s: number) => `2030-01-01T12:00:0${s}Z`;
  const cast = (s: number, ability_id: string, charges_left: number | null): Cast => ({
    kind: "cast", at: at(s), time_recorded: true, player_id: "wren", ability_id, charges_left,
    cast_position: null, position_source: null, missing: charges_left === null ? { charges_left: "Not recorded." } : {},
  });
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, missing: {}, players: [],
    roster: [{ player_id: "wren", name: "Wren", team_id: "north", missing: {} }],
    events: [cast(1, "barrier_orb", 1), cast(2, "slow_orb", null), cast(3, "barrier_orb", null), cast(4, "barrier_orb", 0)],
  });
  const charges = (s: number) => frame(at(s)).players[0].abilities?.map(ability => [ability.id, ability.charges]);
  expect(charges(1)).toEqual([["barrier_orb", 1]]);
  expect(charges(2)).toEqual([["barrier_orb", 1]]);
  expect(charges(3)).toEqual([["barrier_orb", null]]);
  expect(frame(at(3)).players[0].abilities?.[0].missing).toEqual({ charges: "Not recorded." });
  expect(charges(4)).toEqual([["barrier_orb", 0]]);
});

it("gives a sample without a name the last name the game recorded for that player", () => {
  const frame = indexRound({
    game_id: "invented-test", round_number: 1, events: [], missing: {},
    players: [{ ...first, name: null, missing: { name: "Not recorded.", position: "Invented reason." } },
      { ...first, player_id: "moth", name: " " }],
    roster: [{ player_id: "wren", name: "Wren", team_id: "north", missing: {} },
      { player_id: "moth", name: null, team_id: "north", missing: {} }],
  });
  const [wren, moth] = frame(first.at).players;
  expect(wren).toMatchObject({ name: "Wren", missing: { position: "Invented reason." } });
  expect(wren.missing).not.toHaveProperty("name");
  expect(moth.name).toBe(" ");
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

it("keeps a recorded move when Replay places a later event at that same time", () => {
  // Invented round: Wren moves at 0:10. The next event has no time of its own, so it takes 0:10 and follows the move.
  const start = { ...first, at: "2030-01-01T11:00:00Z" };
  const moved = { ...start, at: "2030-01-01T11:00:10Z", previous_event_at: start.at, position: next.position };
  const placed = { ...moved, previous_event_at: moved.at, position: { x: 50, y: 60 } };
  const frame = fromSamples(start, moved, placed);

  expect(frame("2030-01-01T11:00:05Z").players[0]?.position).toEqual({ x: 20, y: 15 });
  expect(frame(moved.at).players[0]).toBe(placed);
});

it("moves a player to where they were last seen alive when they die at that same time", () => {
  // Invented round: two reports at 0:10. One moves Wren, and the next one reports Wren dead there.
  const start = { ...first, at: "2030-01-01T11:00:00Z" };
  const moved = { ...next, at: "2030-01-01T11:00:10Z", previous_event_at: start.at };
  const dead = { ...moved, alive: false };
  const frame = fromSamples(start, moved, dead);

  expect(frame("2030-01-01T11:00:05Z").players[0]).toEqual({ ...start, position: { x: 20, y: 15 } });
  expect(frame(dead.at).players[0]).toBe(dead);
  expect(frame("2030-01-01T11:00:11Z").players[0]).toBe(dead);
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
