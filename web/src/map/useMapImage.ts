import { useEffect, useState } from "react";

export type MapImageStatus = "loading" | "loaded" | "failed";

export interface MapImageState {
  image: HTMLImageElement | null;
  status: MapImageStatus;
}

const FAILED: MapImageState = { image: null, status: "failed" };
const LOADING: MapImageState = { image: null, status: "loading" };

// Loaded images stay for the session so switching maps back and forth does not flash or refetch.
const loaded = new Map<string, HTMLImageElement>();

/** Loads the installed minimap and keeps successful decodes for the session. */
export function useMapImage(url: string | undefined): MapImageState {
  const [result, setResult] = useState<{ url: string; state: MapImageState } | null>(null);

  useEffect(() => {
    if (url === undefined || loaded.has(url)) return;
    const image = new Image();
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
