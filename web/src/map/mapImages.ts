import { getAgentByName, getMapPictureId } from "./catalog";
import { installedImages } from "./installedAssets";

export function mapImagesEnabled() {
  const value = import.meta.env.VITE_MAP_IMAGES?.trim().toLowerCase();
  return value !== "off" && value !== "false" && value !== "0";
}

export function mapImageUrl(name: string | null, kind: "minimap" | "card" = "minimap"): string | undefined {
  const id = getMapPictureId(name);
  return id && mapImagesEnabled() ? installedImages[`./game-assets/${kind}/${id}.png`] : undefined;
}

export function agentPortraitUrl(agent: string | null): string | undefined {
  const id = getAgentByName(agent)?.id;
  return id ? installedImages[`./game-assets/portrait/${id}.png`] : undefined;
}
