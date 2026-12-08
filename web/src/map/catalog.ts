import snapshot from "./data/map-metadata.json";
import type { MapInfo } from "./types";

type Catalog = {
  maps: MapInfo[];
  agents: { id: string; name: string }[];
  mapPictures?: { id: string; name: string }[];
};
const installed = import.meta.glob<Catalog>("./game-assets/catalog.json", { eager: true, import: "default" });
const data: Catalog = installed["./game-assets/catalog.json"] ?? snapshot;
const mapsByName = new Map(data.maps.map((map) => [map.name.toLowerCase(), map]));
const mapPictures = new Map((data.mapPictures ?? data.maps).map(map => [map.name.toLowerCase(), map.id]));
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
