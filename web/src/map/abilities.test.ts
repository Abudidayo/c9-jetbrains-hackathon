import { expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import {
  abilitiesWithoutRecord, abilityInfo, abilityKeyOrder, isPlacedAway, isPlacedFromAfar, isStars, sameAbility, screenDeploys,
} from "./abilities";

// An invented installed catalog: one agent, its abilities and one installed icon.
vi.mock(import("./installedAssets"), () => ({
  installedCatalog: {
    maps: [],
    missingImages: ["ability/spark-ultimate.png"],
    agents: [{
      id: "spark",
      name: "Spark",
      abilities: [
        { slot: "Grenade", name: "Ember Wall" },
        { slot: "Ability1", name: "Flash Step" },
        { slot: "Ability2", name: "Slow Orb" },
        { slot: "Ultimate", name: "Wild/Fire" },
        { slot: "Passive", name: "Warmth" },
      ],
    }, {
      id: "keeper",
      name: "Keeper",
      abilities: [
        { slot: "Grenade", name: "NANO/net" },
        { slot: "Ability1", name: "ALARMBOT" },
        { slot: "Ability2", name: "TURRET" },
        { slot: "Ultimate", name: "DIMENSIONAL DRIFT" },
      ],
    }, {
      id: "astra",
      name: "Astra",
      abilities: [
        { slot: "Grenade", name: "Gravity Well" },
        { slot: "Ability1", name: "Nova Pulse" },
        { slot: "Ability2", name: "Nebula" },
        { slot: "Ultimate", name: "Cosmic Divide" },
        { slot: "Passive", name: "Astral Form" },
      ],
    }],
  },
  installedImages: {
    "./game-assets/ability/spark-ability2.png": "/assets/slow-orb.png",
    "./game-assets/ability/spark-ultimate.png": "/assets/old-wildfire.png",
    "./game-assets/ability/astra-passive.png": "/assets/astral-form.png",
  },
}));

it("finds an ability by its name in the agent's abilities, with its installed icon", () => {
  expect(abilityInfo("Spark", "slow-orb")).toEqual({ name: "Slow Orb", slot: "Ability2", iconUrl: "/assets/slow-orb.png" });
  expect(abilityInfo("spark", "SlowOrb").name).toBe("Slow Orb");
});

it("shows the name, never a broken image, when the icon is missing or the ability is unknown", () => {
  expect(abilityInfo("Spark", "wildfire")).toEqual({ name: "Wild/Fire", slot: "Ultimate", iconUrl: undefined });
  expect(abilityInfo("Spark", "ember-wall").iconUrl).toBeUndefined();
  expect(abilityInfo("Spark", "cloud-burst")).toEqual({ name: "Cloud burst", slot: undefined, iconUrl: undefined });
  expect(abilityInfo(null, "slow-orb").name).toBe("Slow orb");
  expect(abilityInfo("Spark", "0f2a8b9c-1d2e-4f50-8a6b-7c8d9e0f1a2b").name).toBe("Unnamed ability");
});

it("writes a name the catalog spells in capitals only as the game does in a sentence, as on the board", () => {
  expect(abilityInfo("Keeper", "turret").name).toBe("Turret");
  expect(abilityInfo("Keeper", "ALARMBOT").name).toBe("Alarmbot");
  expect(abilityInfo("Keeper", "dimensional-drift").name).toBe("Dimensional Drift");
  expect(abilityInfo("Keeper", "nano-net").name).toBe("NANO/net");
  expect(abilitiesWithoutRecord("Keeper", ["turret"])).toEqual(["NANO/net", "Alarmbot", "Dimensional Drift"]);
});

it("reads Astra's match data IDs, whose E is both Nebula and Dissipate and whose stars are a count of their own", () => {
  expect(abilityInfo("Astra", "nebula-dissipate")).toEqual({ name: "Nebula / Dissipate", slot: "Ability2", iconUrl: undefined });
  // She places her stars from Astral Form, so they take its icon.
  expect(abilityInfo("Astra", "stars")).toEqual({ name: "Stars", slot: "Passive", iconUrl: "/assets/astral-form.png" });
  expect(abilityInfo("Astra", "gravity-well").slot).toBe("Grenade");
  expect(abilityInfo("Astra", "cosmic-divide").slot).toBe("Ultimate");
  // Another agent's ID of the same name is not taken for Astra's.
  expect(abilityInfo("Spark", "stars").slot).toBeUndefined();
  expect(abilitiesWithoutRecord("Astra", ["stars", "nebula-dissipate", "gravity-well"])).toEqual(["Nova Pulse", "Cosmic Divide"]);
  expect([isStars("stars"), isStars("Stars"), isStars("nebula-dissipate")]).toEqual([true, true, false]);
});

it("orders abilities by the keys a player presses, unknown abilities last", () => {
  const ids = ["wildfire", "mystery", "slow-orb", "ember-wall", "flash-step"];
  const sorted = [...ids].sort((a, b) => abilityKeyOrder(abilityInfo("Spark", a)) - abilityKeyOrder(abilityInfo("Spark", b)));
  expect(sorted).toEqual(["ember-wall", "flash-step", "slow-orb", "wildfire", "mystery"]);
});

it("names the abilities with no record, only when every recorded ability is known", () => {
  expect(abilitiesWithoutRecord("Spark", ["slow-orb"])).toEqual(["Ember Wall", "Flash Step", "Wild/Fire"]);
  expect(abilitiesWithoutRecord("Spark", ["slow-orb", "mystery"])).toEqual([]);
  expect(abilitiesWithoutRecord("Nobody", ["slow-orb"])).toEqual([]);
});

it("knows utility placed from afar, where the caster's spot says nothing of where it acted", () => {
  for (const id of ["astral-form", "stars", "nebula-dissipate", "Nebula", "nova_pulse", "gravity-well", "cosmic-divide",
    "sky-smoke", "dark-cover", "ruse"]) {
    expect(isPlacedFromAfar(id)).toBe(true);
  }
  for (const id of ["cloudburst", "toxic-screen", "poison-cloud", "spycam", "trapwire"]) expect(isPlacedFromAfar(id)).toBe(false);
});

it("knows utility placed away from where the player stood, from afar or at a spot they aimed at", () => {
  for (const id of ["nebula", "dark-cover", "arc-rose", "Trapwire", "spycam", "turret", "alarmbot", "lockdown",
    "trademark", "rendezvous", "sonic_sensor", "shear", "barrier-orb"]) {
    expect(isPlacedAway(id)).toBe(true);
  }
  // Thrown, fired or sent out from where the player stood, or acting around them.
  for (const id of ["cloudburst", "toxic-screen", "poison-cloud", "cyber-cage", "nanoswarm", "razorvine", "owl-drone",
    "steel-garden", "fault-line"]) {
    expect(isPlacedAway(id)).toBe(false);
  }
  // The Utility lens says only utility placed from afar is placed from afar.
  expect(isPlacedFromAfar("arc-rose")).toBe(false);
});

type Cast = components["schemas"]["Cast"];
type Player = components["schemas"]["PlayerSample"];
const use = (at: string, cast_position: Cast["cast_position"], player_id = "ivy", ability_id = "toxic-screen"): Cast => ({
  kind: "cast", at: `2030-01-01T12:00:${at}Z`, time_recorded: true, player_id, ability_id, charges_left: 0,
  screen_deploy: false, cast_position, position_source: cast_position ? "feed" : null, missing: {},
});
const sample = (at: string, charges: number | null): Player => ({
  player_id: "ivy", team_id: "north", name: "Ivy", agent: "Viper", at: `2030-01-01T12:00:${at}Z`, previous_event_at: null,
  position: { x: 0, y: 0 }, alive: true, weapon: null, missing: {},
  abilities: [{ id: "toxic-screen", charges, missing: {} }],
});
const deploys = (events: Cast[], players: Player[] = []) =>
  screenDeploys({ game_id: "invented", round_number: 1, missing: {}, alive: [], star_uses: [], events, players });

it("keeps a mark for the round only for the use that sent a Toxic Screen out, at its own recorded position", () => {
  // Invented: Ivy sends the screen out at 0:01 and switches it on again at 0:09 elsewhere. Other utility never stays.
  const deploy = { ...use("01", { x: 1, y: 2 }), screen_deploy: true };
  expect([...deploys([deploy, use("09", { x: 5, y: 6 }), use("02", { x: 1, y: 2 }, "ivy", "poison-cloud")])])
    .toEqual([deploy]);
  // Each Viper has her own screen.
  const other = { ...use("03", { x: 7, y: 8 }, "moss"), screen_deploy: true };
  expect(deploys([deploy, other]).size).toBe(2);
  // A deploy with no recorded position or time gives no mark, and the switch-on is never taken for it.
  expect(deploys([use("01", null), use("09", { x: 5, y: 6 })]).size).toBe(0);
  expect(deploys([{ ...deploy, time_recorded: false }, use("09", { x: 5, y: 6 })]).size).toBe(0);
  // Her inventory showed the screen spent before her first recorded use: that use only switched it on.
  expect(deploys([use("09", { x: 5, y: 6 })], [sample("05", 0)]).size).toBe(0);
  // Equal timestamps alone cannot tell whether the inventory was updated before the cast.
  const atUse = [sample("01", 0)];
  expect(deploys([deploy], atUse).size).toBe(1);
  expect(deploys([{ ...deploy, screen_deploy: false }], atUse).size).toBe(0);
});

it("knows an ability by any recorded spelling", () => {
  expect(sameAbility("dark-cover", "Dark Cover")).toBe(true);
  expect(sameAbility("dark-cover", "paranoia")).toBe(false);
  expect(sameAbility("影", "光")).toBe(false);
});
