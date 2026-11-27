import { describe, expect, it } from "vitest";
import { listAgents } from "@/maps";
import { groupAgentsByRole, matchesQuery, sameItem } from "./paletteModel";

const agents = listAgents();
const names = (groups: ReturnType<typeof groupAgentsByRole>) =>
  groups.flatMap((g) => g.agents.map((a) => a.name));

describe("palette grouping and filtering", () => {
  it("groups every agent by role in the usual order, each group sorted by name", () => {
    const groups = groupAgentsByRole(agents);
    expect(groups.map((g) => g.role)).toEqual(["Duelist", "Initiator", "Controller", "Sentinel"]);
    expect(names(groups)).toHaveLength(agents.length);
    for (const group of groups) {
      expect(group.agents.every((a) => a.role === group.role)).toBe(true);
      const sorted = [...group.agents].sort((a, b) => a.name.localeCompare(b.name));
      expect(group.agents).toEqual(sorted);
    }
  });

  it("filters by agent name, ignoring case and punctuation", () => {
    expect(names(groupAgentsByRole(agents, "omen"))).toEqual(["Omen"]);
    expect(names(groupAgentsByRole(agents, "  KAYO "))).toContain("KAY/O");
    expect(names(groupAgentsByRole(agents, "kay/o"))).toContain("KAY/O");
  });

  it("filters by role and by ability name", () => {
    const sentinels = groupAgentsByRole(agents, "sentinel");
    expect(sentinels.map((g) => g.role)).toEqual(["Sentinel"]);
    expect(names(groupAgentsByRole(agents, "dark cover"))).toEqual(["Omen"]);
    expect(names(groupAgentsByRole(agents, "toxic screen"))).toEqual(["Viper"]);
  });

  it("returns no groups when nothing matches", () => {
    expect(groupAgentsByRole(agents, "zzzz")).toEqual([]);
    expect(matchesQuery(agents[0]!, "")).toBe(true);
  });

  it("compares placeable items", () => {
    const wall = { token_type: "ability", agent: "Sage", slot: "Grenade" } as const;
    expect(sameItem(wall, { ...wall })).toBe(true);
    expect(sameItem(wall, { ...wall, slot: "Ultimate" })).toBe(false);
    expect(sameItem(wall, { token_type: "agent", agent: "Sage" })).toBe(false);
    expect(sameItem(null, wall)).toBe(false);
  });
});
