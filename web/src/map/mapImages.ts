import type { MapInfo } from "./types";

/**
 * Build-time switch for Riot's map art. `VITE_MAP_IMAGES=off` (also `false` or `0`) makes every map use the
 * labelled fallback and skips the map picture request. Read at call time so tests can stub it.
 */
export function mapImagesEnabled(env: { VITE_MAP_IMAGES?: string } = import.meta.env): boolean {
  const value = env.VITE_MAP_IMAGES?.trim().toLowerCase();
  return value !== "off" && value !== "false" && value !== "0";
}

/** The minimap image URL, or `undefined` when images are switched off. */
export function getMapImageUrl(map: MapInfo, env?: { VITE_MAP_IMAGES?: string }): string | undefined {
  return mapImagesEnabled(env) ? map.imageUrl : undefined;
}
