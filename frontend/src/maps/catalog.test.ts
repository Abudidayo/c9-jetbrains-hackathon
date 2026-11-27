import { afterEach, describe, expect, it, vi } from "vitest";
import matchSample from "@fixtures/match-timeline.sample.json";
import {
  ABILITY_SLOTS,
  getAbility,
  getAgentById,
  getAgentByName,
  getMapById,
  getMapByName,
  getMapImageUrl,
  getSnapshotSource,
  listAgents,
  listMaps,
  mapImagesEnabled,
} from "./index";

const ASCENT_ID = "7eaecc1b-4337-bbf6-6ab9-04b8f06b3319";

describe("snapshot", () => {
  it("records where and when it was taken", () => {
    const source = getSnapshotSource();
    expect(source.mapsUrl).toBe("https://valorant-api.com/v1/maps");
    expect(source.retrievedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("lists only maps that can be drawn: image, callouts and a real transform", () => {
    const maps = listMaps();
    expect(maps.length).toBeGreaterThanOrEqual(10);
    expect(maps.map((m) => m.name)).toEqual([...maps.map((m) => m.name)].sort());
    for (const map of maps) {
      expect(map.imageUrl, map.name).toMatch(/^https:\/\/media\.valorant-api\.com\/maps\/.+\.png$/);
      expect(map.callouts.length, map.name).toBeGreaterThan(0);
      expect(map.xMultiplier, map.name).not.toBe(0);
      expect(map.yMultiplier, map.name).not.toBe(0);
    }
    expect(new Set(maps.map((m) => m.id)).size).toBe(maps.length);
  });

  it("lists every playable agent with a role, icons and abilities in a known slot", () => {
    const agents = listAgents();
    expect(agents.length).toBeGreaterThanOrEqual(25);
    for (const agent of agents) {
      expect(agent.role, agent.name).not.toBe("Unknown");
      expect(agent.iconUrl, agent.name).toMatch(/^https:\/\//);
      expect(agent.iconSmallUrl, agent.name).toMatch(/^https:\/\//);
      expect(agent.abilities.length, agent.name).toBeGreaterThanOrEqual(4);
      const slots = agent.abilities.map((a) => a.slot);
      for (const slot of slots) expect(ABILITY_SLOTS).toContain(slot);
      expect(new Set(slots).size, agent.name).toBe(slots.length);
      expect(slots, agent.name).toEqual(
        [...slots].sort((a, b) => ABILITY_SLOTS.indexOf(a) - ABILITY_SLOTS.indexOf(b)),
      );
    }
  });
});

describe("map lookups", () => {
  it("finds a map by id and by name, ignoring case", () => {
    const ascent = getMapById(ASCENT_ID);
    expect(ascent?.name).toBe("Ascent");
    expect(getMapByName("ascent")).toBe(ascent);
    expect(getMapByName("  ASCENT ")).toBe(ascent);
    expect(getMapById(ASCENT_ID.toUpperCase())).toBe(ascent);
  });

  it("returns undefined, never throws, for anything unknown", () => {
    expect(getMapById("nope")).toBeUndefined();
    expect(getMapById("")).toBeUndefined();
    expect(getMapByName("")).toBeUndefined();
    expect(getMapByName("The Range")).toBeUndefined();
    expect(getMapByName("Gauntlet")).toBeUndefined();
  });

  it("resolves the map of the synthetic sample match", () => {
    expect(getMapById(matchSample.match.map.id)?.name).toBe(matchSample.match.map.name);
  });
});

describe("agent lookups", () => {
  it("finds KAY/O however it is written", () => {
    const kayo = getAgentByName("KAY/O");
    expect(kayo?.id).toBe("601dbbe7-43ce-be57-2a40-4abd24953621");
    expect(getAgentByName("kay/o")).toBe(kayo);
    expect(getAgentByName("KAYO")).toBe(kayo);
    expect(getAgentByName("Kay-O")).toBe(kayo);
    expect(getAgentById("601DBBE7-43CE-BE57-2A40-4ABD24953621")).toBe(kayo);
  });

  it("returns undefined, never throws, for anything unknown", () => {
    expect(getAgentByName("")).toBeUndefined();
    expect(getAgentByName("Not An Agent")).toBeUndefined();
    expect(getAgentById("nope")).toBeUndefined();
  });

  it("finds an ability by slot", () => {
    const omen = getAgentByName("Omen");
    expect(omen).toBeDefined();
    if (!omen) return;
    expect(getAbility(omen, "Ability2")?.name).toBe("Dark Cover");
    expect(getAbility(omen, "Ultimate")?.name).toBe("From the Shadows");
    const fakeAgent = { ...omen, abilities: [] };
    expect(getAbility(fakeAgent, "Grenade")).toBeUndefined();
  });

  it("agrees with the agents and ability names in the synthetic sample match", () => {
    for (const player of matchSample.players) {
      const agent = getAgentById(player.agent.id);
      expect(agent?.name, player.id).toBe(player.agent.name);
      expect(getAgentByName(player.agent.name), player.id).toBe(agent);
    }
    const playerAgent = new Map(matchSample.players.map((p) => [p.id, getAgentById(p.agent.id)]));
    for (const round of matchSample.rounds) {
      for (const event of round.events) {
        if (event.type !== "ability_cast" || !event.ability) continue;
        const agent = playerAgent.get(event.player_id);
        expect(agent).toBeDefined();
        if (!agent) continue;
        expect(getAbility(agent, event.ability.slot as (typeof ABILITY_SLOTS)[number])?.name).toBe(
          event.ability.name,
        );
      }
    }
  });
});

describe("VITE_MAP_IMAGES flag", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is on by default", () => {
    expect(mapImagesEnabled({})).toBe(true);
    expect(mapImagesEnabled({ VITE_MAP_IMAGES: "on" })).toBe(true);
    expect(mapImagesEnabled({ VITE_MAP_IMAGES: "" })).toBe(true);
  });

  it("turns off for off, false and 0, in any case", () => {
    for (const value of ["off", "OFF", " Off ", "false", "0"]) {
      expect(mapImagesEnabled({ VITE_MAP_IMAGES: value }), value).toBe(false);
    }
  });

  it("reads the Vite env when no env is passed, and withholds the image URL when off", () => {
    const ascent = getMapById(ASCENT_ID);
    expect(ascent).toBeDefined();
    if (!ascent) return;
    expect(getMapImageUrl(ascent)).toBe(ascent.imageUrl);
    vi.stubEnv("VITE_MAP_IMAGES", "off");
    expect(mapImagesEnabled()).toBe(false);
    expect(getMapImageUrl(ascent)).toBeUndefined();
  });
});
