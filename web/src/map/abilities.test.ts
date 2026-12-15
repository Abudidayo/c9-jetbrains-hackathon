import { expect, it, vi } from "vitest";
import { abilitiesWithoutRecord, abilityInfo, abilityKeyOrder, isPlacedFromAfar, utilityOriginKey } from "./abilities";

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
    }],
  },
  installedImages: {
    "./game-assets/ability/spark-ability2.png": "/assets/slow-orb.png",
    "./game-assets/ability/spark-ultimate.png": "/assets/old-wildfire.png",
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
  for (const id of ["astral-form", "Nebula", "nova_pulse", "gravity-well", "cosmic-divide", "sky-smoke", "dark-cover", "ruse"]) {
    expect(isPlacedFromAfar(id)).toBe(true);
  }
  for (const id of ["cloudburst", "toxic-screen", "poison-cloud", "spycam", "trapwire"]) expect(isPlacedFromAfar(id)).toBe(false);
});

it("keeps a mark for the round only for a Toxic Screen, the one utility that starts where the player stood", () => {
  expect(utilityOriginKey("ivy", "toxic-screen")).toBe("ivy:toxicscreen");
  // Placed at a targeted spot, between surfaces or through a wall, thrown, or placed from afar: where the player
  // stood is not where it is.
  for (const elsewhere of ["trapwire", "turret", "trademark", "rendezvous", "sonic-sensor", "shear", "arc-rose",
    "poison-cloud", "spycam", "cyber-cage", "nanoswarm", "alarmbot", "razorvine", "nebula"]) {
    expect(utilityOriginKey("p", elsewhere)).toBeUndefined();
  }
});
