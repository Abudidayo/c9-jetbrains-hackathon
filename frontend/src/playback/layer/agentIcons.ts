import { useEffect, useState } from "react";
import type { Player } from "@/contract/match-timeline";
import { getAgentById, getAgentByName, mapImagesEnabled, type AgentInfo } from "@/maps";

/** The agent of a player in the committed metadata, if it is known. */
export function agentInfoOf(player: Player): AgentInfo | undefined {
  if (!player.agent) return undefined;
  return (player.agent.id ? getAgentById(player.agent.id) : undefined) ?? getAgentByName(player.agent.name);
}

/** The icon URL of the agent, or null when Riot art is switched off or the agent is unknown. */
export function agentIconUrl(agent: AgentInfo | undefined): string | null {
  if (!agent || !mapImagesEnabled()) return null;
  return agent.iconSmallUrl || agent.iconUrl || null;
}

export type IconImage = HTMLImageElement | HTMLCanvasElement;

const ICON_SIZE = 96;
const cache = new Map<string, Promise<IconImage | null>>();

/** Halves the image until it is close to the size it is drawn at, so a 1024 px icon stays smooth when it is small. */
function downscale(image: HTMLImageElement): IconImage {
  let width = image.naturalWidth;
  let height = image.naturalHeight;
  if (width <= ICON_SIZE * 2 || height <= ICON_SIZE * 2) return image;
  let source: CanvasImageSource = image;
  while (width > ICON_SIZE * 2) {
    width = Math.max(ICON_SIZE, Math.round(width / 2));
    height = Math.max(ICON_SIZE, Math.round(height / 2));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return image;
    context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, width, height);
    source = canvas;
  }
  return source;
}

/**
 * Loads an icon once and shares it between all users. `crossOrigin = "anonymous"` keeps the stage exportable
 * (media.valorant-api.com sends permissive CORS). Resolves to null when it fails.
 */
export function loadIcon(url: string): Promise<IconImage | null> {
  let loading = cache.get(url);
  if (!loading) {
    loading = new Promise((resolve) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => resolve(downscale(image));
      image.onerror = () => resolve(null);
      image.src = url;
    });
    cache.set(url, loading);
  }
  return loading;
}

/** Forgets the loaded icons (tests). */
export function clearIconCache(): void {
  cache.clear();
}

/** The loaded icon for a URL (null while loading, when it failed, or for no URL). Requests nothing for null. */
export function useIcon(url: string | null): IconImage | null {
  const [loaded, setLoaded] = useState<{ url: string; image: IconImage } | null>(null);
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    void loadIcon(url).then((image) => {
      if (!cancelled && image) setLoaded({ url, image });
    });
    return () => {
      cancelled = true;
    };
  }, [url]);
  return url && loaded?.url === url ? loaded.image : null;
}
