import { expect, it } from "vitest";
import type { components } from "../api/schema";
import { timestampMicros } from "../api/timestamps";
import type { Timeline } from "../map/frame";
import { roundDoing } from "./playerDoing";

// An invented round: Ivory (Viper) and Moss (Sage) on one team, Reed on the other.
const start = timestampMicros("2030-01-01T12:00:00Z");
const at = (seconds: number) => new Date(Date.UTC(2030, 0, 1, 12, 0, 0) + seconds * 1000).toISOString();
const moment = (seconds: number) => start + seconds * 1_000_000;
const cast = (seconds: number, player_id: string, ability_id: string, time_recorded = true): components["schemas"]["Cast"] => ({
  at: at(seconds), kind: "cast", time_recorded, player_id, ability_id, screen_deploy: false, charges_left: 0,
  cast_position: null, position_source: null, missing: {},
});
const spike = (seconds: number, action: string, player_id: string | null): components["schemas"]["Spike"] => ({
  at: at(seconds), kind: "spike", time_recorded: true, action, player_id, site_status: "not_a_plant", missing: {},
});
const kill = (seconds: number, killer_id: string, victim_id: string) =>
  ({ kind: "kill" as const, time_recorded: true, at: at(seconds), killer_id, victim_id });
const sample = (player_id: string, agent: string) => ({ at: at(0), previous_event_at: null, player_id, agent, name: player_id,
  team_id: "blue", position: { x: 0, y: 0 }, alive: true, abilities: null, weapon: null, missing: {} });
const round = (events: Timeline["events"]): Timeline => ({
  game_id: "invented-test", round_number: 1, missing: {}, alive: [], star_uses: [], events,
  players: [sample("ivory", "Viper"), sample("moss", "Sage"), sample("reed", "Sova")],
});
const words = (doing: ReadonlyMap<string, readonly { text: string }[]>) =>
  Object.fromEntries([...doing].map(([player, list]) => [player, list.map(({ text }) => text)]));

it("says an ability was used for three seconds after its use, the latest first, and once each", () => {
  const doingAt = roundDoing(round([cast(10, "ivory", "snake-bite"), cast(11, "ivory", "poison-cloud"),
    cast(11.5, "ivory", "snake-bite"), cast(12, "moss", "slow-orb")]));
  expect(words(doingAt(moment(9.9)))).toEqual({});
  expect(words(doingAt(moment(10)))).toEqual({ ivory: ["Used Snake Bite"] });
  expect(words(doingAt(moment(12)))).toEqual({ ivory: ["Used Snake Bite", "Used Poison Cloud"], moss: ["Used Slow Orb"] });
  expect(words(doingAt(moment(14.9)))).toEqual({ moss: ["Used Slow Orb"] });
  expect(words(doingAt(moment(15)))).toEqual({});
});

it("says nothing of an event whose time was not recorded", () => {
  expect(words(roundDoing(round([cast(10, "ivory", "snake-bite", false)]))(moment(10.5)))).toEqual({});
});

it("says a player is planting from the recorded start until the plant is done, at most four seconds", () => {
  const done = roundDoing(round([spike(20, "player-started-plantBomb", "reed"), spike(23, "player-completed-plantBomb", "reed")]));
  expect(words(done(moment(19.9)))).toEqual({});
  expect(words(done(moment(20)))).toEqual({ reed: ["Planting"] });
  expect(words(done(moment(22.9)))).toEqual({ reed: ["Planting"] });
  expect(words(done(moment(23)))).toEqual({});
  // The feed records no plant being let go, so a start with no end is shown no longer than a plant takes.
  const letGo = roundDoing(round([spike(20, "player-started-plantBomb", "reed")]));
  expect(words(letGo(moment(23.9)))).toEqual({ reed: ["Planting"] });
  expect(words(letGo(moment(24)))).toEqual({});
});

it("says a player is defusing for at most seven seconds, and no longer once they die", () => {
  const defuse = roundDoing(round([spike(40, "player-started-defuseBomb", "moss")]));
  expect(words(defuse(moment(46.9)))).toEqual({ moss: ["Defusing"] });
  expect(words(defuse(moment(47)))).toEqual({});
  const killed = roundDoing(round([spike(40, "player-started-defuseBomb", "moss"), kill(42, "reed", "moss")]));
  expect(words(killed(moment(41)))).toEqual({ moss: ["Defusing"] });
  expect(words(killed(moment(42)))).toEqual({});
});
