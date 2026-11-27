import { ABILITY_SLOTS, type AbilitySlot, type AgentInfo } from "@/maps";

/** The four slots a token can use (passives are not placeable). */
export type PlaceableSlot = Exclude<AbilitySlot, "Passive">;
export const PLACEABLE_SLOTS: readonly PlaceableSlot[] = ABILITY_SLOTS.filter(
  (slot): slot is PlaceableSlot => slot !== "Passive",
);

export const SLOT_LABELS: Record<PlaceableSlot, string> = {
  Grenade: "Grenade",
  Ability1: "Ability 1",
  Ability2: "Ability 2",
  Ultimate: "Ultimate",
};

/** What the user chose to place. */
export type PlaceableItem =
  { token_type: "agent"; agent: string } | { token_type: "ability"; agent: string; slot: PlaceableSlot };

export const sameItem = (a: PlaceableItem | null, b: PlaceableItem | null): boolean =>
  a !== null &&
  b !== null &&
  a.token_type === b.token_type &&
  a.agent === b.agent &&
  (a.token_type === "agent" || (b.token_type === "ability" && a.slot === b.slot));

const ROLE_ORDER = ["Duelist", "Initiator", "Controller", "Sentinel"];

export interface RoleGroup {
  role: string;
  agents: AgentInfo[];
}

const fold = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Does the agent match a search? Agent name, role or any ability name, ignoring case and punctuation. */
export function matchesQuery(agent: AgentInfo, query: string): boolean {
  const q = fold(query);
  if (q === "") return true;
  return (
    fold(agent.name).includes(q) ||
    fold(agent.role).includes(q) ||
    agent.abilities.some((ability) => ability.slot !== "Passive" && fold(ability.name).includes(q))
  );
}

/** Agents that match the query, grouped by role (Duelist, Initiator, Controller, Sentinel, then any other), by name. */
export function groupAgentsByRole(agents: readonly AgentInfo[], query = ""): RoleGroup[] {
  const groups = new Map<string, AgentInfo[]>();
  for (const agent of agents) {
    if (!matchesQuery(agent, query)) continue;
    const list = groups.get(agent.role) ?? [];
    list.push(agent);
    groups.set(agent.role, list);
  }
  const rank = (role: string) => {
    const i = ROLE_ORDER.indexOf(role);
    return i === -1 ? ROLE_ORDER.length : i;
  };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([role, list]) => ({ role, agents: [...list].sort((a, b) => a.name.localeCompare(b.name)) }));
}
