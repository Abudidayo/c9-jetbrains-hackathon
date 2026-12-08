import { getAgentByName, getMapPictureId } from "./catalog";

// Vite resolves only files installed by fetch:assets, including in an offline build.
const files = import.meta.glob<string>("./game-assets/*/*.png", {
  eager: true, import: "default", query: "?url&no-inline",
});

export function mapImagesEnabled() {
  const value = import.meta.env.VITE_MAP_IMAGES?.trim().toLowerCase();
  return value !== "off" && value !== "false" && value !== "0";
}

export function mapImageUrl(name: string | null, kind: "minimap" | "card" = "minimap"): string | undefined {
  const id = getMapPictureId(name);
  return id && mapImagesEnabled() ? files[`./game-assets/${kind}/${id}.png`] : undefined;
}

export function agentPortraitUrl(agent: string | null): string | undefined {
  const id = getAgentByName(agent)?.id;
  return id ? files[`./game-assets/portrait/${id}.png`] : undefined;
}
