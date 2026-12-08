import { useEffect, useState } from "react";
import { getMapImageUrl } from "./mapImages";
import type { MapInfo } from "./types";

export type MapImageStatus = "loading" | "loaded" | "failed";

export interface MapImageState {
  image: HTMLImageElement | null;
  status: MapImageStatus;
}

const FAILED: MapImageState = { image: null, status: "failed" };
const LOADING: MapImageState = { image: null, status: "loading" };

// Loaded images stay for the session so switching maps back and forth does not flash or refetch.
const loaded = new Map<string, HTMLImageElement>();

/**
 * Loads a map's minimap image. Nothing is requested until a component calls this, and never when images are switched
 * off (`VITE_MAP_IMAGES=off`) or no map is given: those report "failed", which is the stage's cue to draw the
 * schematic. The element has `crossOrigin = "anonymous"`, so the canvas stays exportable (the media host answers
 * with `access-control-allow-origin: *`).
 */
export function useMapImage(map: MapInfo | undefined): MapImageState {
  const url = map ? getMapImageUrl(map) : undefined;
  const [result, setResult] = useState<{ url: string; state: MapImageState } | null>(null);

  useEffect(() => {
    if (url === undefined || loaded.has(url)) return;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      loaded.set(url, image);
      setResult({ url, state: { image, status: "loaded" } });
    };
    image.onerror = () => {
      setResult({ url, state: FAILED });
    };
    image.src = url;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [url]);

  if (url === undefined) return FAILED;
  const cached = loaded.get(url);
  if (cached) return { image: cached, status: "loaded" };
  return result?.url === url ? result.state : LOADING;
}
