import { useMemo } from "react";
import { readFloor } from "./floor";
import { mapImageUrl } from "./mapImages";
import { useMapImage } from "./useMapImage";

/** Where the named map's floor is, read from its installed picture, or null while it loads or when there is none. */
export function useMapFloor(mapName: string | null) {
  const art = useMapImage(mapImageUrl(mapName));
  return useMemo(() => art.image ? readFloor(art.image) : null, [art.image]);
}
