import { describe, expect, it } from "vitest";
import { getAbility, getAgentByName } from "@/maps";
import { getAbilityShape, isDirectional, listAbilityShapes } from "./abilityShapes";

describe("ability shape table", () => {
  it("only names agents and slots that exist in the catalog, with positive sizes", () => {
    for (const { agent, slot, shape } of listAbilityShapes()) {
      const info = getAgentByName(agent);
      expect(info, agent).toBeDefined();
      expect(getAbility(info!, slot), `${agent} ${slot}`).toBeDefined();
      expect(shape.sizeGameUnits).toBeGreaterThan(0);
      expect(["circle", "line", "cone"]).toContain(shape.shape);
    }
  });

  it("looks up by agent name without case or punctuation and gives none otherwise", () => {
    expect(getAbilityShape("omen", "Ability2").shape).toBe("circle");
    expect(getAbilityShape("kayo", "Grenade").shape).toBe("circle");
    expect(getAbilityShape("Omen", "Ultimate")).toEqual({ shape: "none", sizeGameUnits: 0 });
    expect(getAbilityShape("Nobody", "Grenade").shape).toBe("none");
    expect(getAbilityShape("Omen", null).shape).toBe("none");
  });

  it("only walls and cones have a direction", () => {
    expect(isDirectional(getAbilityShape("Sage", "Grenade"))).toBe(true);
    expect(isDirectional(getAbilityShape("Breach", "Ability1"))).toBe(true);
    expect(isDirectional(getAbilityShape("Omen", "Ability2"))).toBe(false);
  });
});
