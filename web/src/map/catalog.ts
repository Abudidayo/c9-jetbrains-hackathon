import { withCalloutFixes } from "./calloutFixes";
import { installedCatalog } from "./installedAssets";
import snapshot from "./data/map-metadata.json";
import { sameSpelling, spellingKey } from "./spelling";
import type { MapInfo } from "./types";

const data = installedCatalog ?? snapshot;
const mapsByName = new Map(withCalloutFixes(data.maps).map((map) => [map.name.toLowerCase(), map]));
const mapPictures = new Map((installedCatalog?.mapPictures ?? data.maps).map(map => [map.name.toLowerCase(), map.id]));
const agentsById = new Map(data.agents.map((agent) => [agent.id, agent]));
const agentsByName = new Map(data.agents.map((agent) => [spellingKey(agent.name), agent]));

export function getMapByName(name: string | null): MapInfo | undefined {
  return mapsByName.get(name?.trim().toLowerCase() ?? "");
}

export function getMapPictureId(name: string | null) {
  return mapPictures.get(name?.trim().toLowerCase() ?? "");
}

export function getAgentByName(name: string | null) {
  const key = name?.trim() ?? "";
  return agentsById.get(key.toLowerCase()) ?? agentsByName.get(spellingKey(key));
}

const agentId = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

/**
 * The agent's name for the screen. The feed can give an agent by its ID instead of its name, so a known ID is named
 * from the installed game data. An unknown ID is never shown: undefined means the agent is unknown.
 */
export function agentDisplayName(agent: string | null): string | undefined {
  const known = getAgentByName(agent);
  if (known) return known.name;
  const raw = agent?.trim();
  return raw && !agentId.test(raw) ? raw : undefined;
}

/** Whether two recorded agents are the same one, in any spelling or by ID. A blank agent is an unknown one. */
export function sameAgent(a: string | null | undefined, b: string | null | undefined) {
  const name = (agent: string | null | undefined) => getAgentByName(agent ?? null)?.name ?? agent?.trim() ?? "";
  return sameSpelling(name(a), name(b));
}
