import { installedCatalog } from "./installedAssets";
import snapshot from "./data/map-metadata.json";
import type { MapInfo } from "./types";

const data = installedCatalog ?? snapshot;
const mapsByName = new Map(data.maps.map((map) => [map.name.toLowerCase(), map]));
const mapPictures = new Map((installedCatalog?.mapPictures ?? data.maps).map(map => [map.name.toLowerCase(), map.id]));
const agentKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const agentsById = new Map(data.agents.map((agent) => [agent.id, agent]));
const agentsByName = new Map(data.agents.map((agent) => [agentKey(agent.name), agent]));

export function getMapByName(name: string | null): MapInfo | undefined {
  return mapsByName.get(name?.trim().toLowerCase() ?? "");
}

export function getMapPictureId(name: string | null) {
  return mapPictures.get(name?.trim().toLowerCase() ?? "");
}

export function getAgentByName(name: string | null) {
  const key = name?.trim() ?? "";
  return agentsById.get(key.toLowerCase()) ?? agentsByName.get(agentKey(key));
}
