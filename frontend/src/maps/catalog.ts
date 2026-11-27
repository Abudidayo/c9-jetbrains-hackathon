import snapshot from "./data/map-metadata.json";
import type { Ability, AbilitySlot, AgentInfo, MapInfo, MapMetadataSnapshot } from "./types";

// The JSON is typed by inference (slots are plain strings); the shape is checked by catalog.test.ts.
const data = snapshot as MapMetadataSnapshot;

const mapsById = new Map(data.maps.map((map) => [map.id.toLowerCase(), map]));
const mapsByName = new Map(data.maps.map((map) => [map.name.trim().toLowerCase(), map]));
const agentsById = new Map(data.agents.map((agent) => [agent.id.toLowerCase(), agent]));
/** Agent names compare without case, spaces or punctuation, so "KAY/O", "kayo" and "Kay-O" are one agent. */
const agentKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const agentsByName = new Map(data.agents.map((agent) => [agentKey(agent.name), agent]));

/** Where and when the snapshot was taken. */
export function getSnapshotSource(): MapMetadataSnapshot["source"] {
  return data.source;
}

/** Every map the board can draw, sorted by name. */
export function listMaps(): readonly MapInfo[] {
  return data.maps;
}

/** Look a map up by its valorant-api.com uuid (the `map.id` of a MatchTimeline). Unknown ids give `undefined`. */
export function getMapById(id: string): MapInfo | undefined {
  return mapsById.get(id.toLowerCase());
}

/** Look a map up by display name, ignoring case and surrounding spaces. Unknown names give `undefined`. */
export function getMapByName(name: string): MapInfo | undefined {
  return mapsByName.get(name.trim().toLowerCase());
}

/** Every playable agent, sorted by name. */
export function listAgents(): readonly AgentInfo[] {
  return data.agents;
}

export function getAgentById(id: string): AgentInfo | undefined {
  return agentsById.get(id.toLowerCase());
}

/** Look an agent up by display name; `KAY/O` also matches "kayo" and "Kay-O". Unknown names give `undefined`. */
export function getAgentByName(name: string): AgentInfo | undefined {
  return agentsByName.get(agentKey(name));
}

/** The agent's ability in a slot, or `undefined` when it has none there. */
export function getAbility(agent: AgentInfo, slot: AbilitySlot): Ability | undefined {
  return agent.abilities.find((ability) => ability.slot === slot);
}
