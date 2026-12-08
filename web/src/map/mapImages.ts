import { getAgentByName, getMapPictureId } from "./catalog";
import { installedCatalog, installedImages } from "./installedAssets";

const missingImages = new Set(installedCatalog?.missingImages);
function installedImage(path: string): string | undefined {
  // An older copy can still be on disk after a failed refresh.
  return missingImages.has(path) ? undefined : installedImages[`./game-assets/${path}`];
}

export function mapImagesEnabled() {
  const value = import.meta.env.VITE_MAP_IMAGES?.trim().toLowerCase();
  return value !== "off" && value !== "false" && value !== "0";
}

export function mapImageUrl(name: string | null, kind: "minimap" | "card" = "minimap"): string | undefined {
  const id = getMapPictureId(name);
  return id && mapImagesEnabled() ? installedImage(`${kind}/${id}.png`) : undefined;
}

export function agentPortraitUrl(agent: string | null): string | undefined {
  const id = getAgentByName(agent)?.id;
  return id ? installedImage(`portrait/${id}.png`) : undefined;
}
