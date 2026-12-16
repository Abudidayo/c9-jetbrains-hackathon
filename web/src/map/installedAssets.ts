import type { MapInfo } from "./types";

type Catalog = {
  maps: MapInfo[];
  agents: { id: string; name: string; abilities?: { slot: string; name: string }[] }[];
  missingImages?: string[];
  mapPictures?: { id: string; name: string }[];
  /** Guns by name, for their pictures. A catalog installed before guns were added has none. */
  weapons?: { id: string; name: string }[];
};
const catalogs = import.meta.glob<Catalog>("./game-assets/catalog.json", { eager: true, import: "default" });
export const installedCatalog: Catalog | undefined = catalogs["./game-assets/catalog.json"];
export const installedImages = import.meta.glob<string>("./game-assets/*/*.png", {
  eager: true, import: "default", query: "?url&no-inline",
});
