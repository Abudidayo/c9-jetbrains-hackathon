import { afterEach, expect, it, vi } from "vitest";
import { agentPortraitUrl, gunPictureUrl, mapImageUrl } from "./mapImages";

// Invented installed catalog and Vite output. Exercises the same name and path lookups as the app.
vi.mock(import("./installedAssets"), () => ({
  installedCatalog: {
    maps: [],
    missingImages: ["minimap/dune.png", "portrait/ash.png"],
    mapPictures: [{ id: "harbor", name: "Harbor" }, { id: "dune", name: "Dune" }],
    agents: [{ id: "light", name: "Bolt/Light" }, { id: "ash", name: "Ash" }],
    weapons: [{ id: "g1", name: "Practice Rifle" }, { id: "g2", name: "Practice Pistol" }],
  },
  installedImages: {
    "./game-assets/minimap/harbor.png": "/assets/harbor-minimap.png",
    "./game-assets/minimap/dune.png": "/assets/old-dune.png",
    "./game-assets/portrait/ash.png": "/assets/old-ash.png",
    "./game-assets/card/harbor.png": "/assets/harbor-card.png",
    "./game-assets/portrait/light.png": "/assets/bolt-light.png",
    "./game-assets/weapon/g1.png": "/assets/practice-rifle.png",
  },
}));

afterEach(() => vi.unstubAllEnvs());

it("finds installed local map and agent images by name or agent ID", () => {
  expect(mapImageUrl(" HaRbOr ")).toBe("/assets/harbor-minimap.png");
  expect(mapImageUrl("harbor", "card")).toBe("/assets/harbor-card.png");
  expect(agentPortraitUrl("Bolt-Light")).toBe("/assets/bolt-light.png");
  expect(agentPortraitUrl("light")).toBe("/assets/bolt-light.png");
});

it("skips files marked missing after a refresh, absent files and unknown names", () => {
  expect(mapImageUrl("Dune")).toBeUndefined();
  expect(mapImageUrl("Dune", "card")).toBeUndefined();
  expect(agentPortraitUrl("Ash")).toBeUndefined();
  expect(mapImageUrl("https://example.org/invented.png")).toBeUndefined();
  expect(agentPortraitUrl("https://example.org/invented.png")).toBeUndefined();
});

it("honours disabled map pictures even when the files are installed", () => {
  vi.stubEnv("VITE_MAP_IMAGES", "off");
  expect(mapImageUrl("Harbor")).toBeUndefined();
  expect(mapImageUrl("Harbor", "card")).toBeUndefined();
  expect(agentPortraitUrl("Bolt/Light")).toBe("/assets/bolt-light.png");
});

it("finds an installed gun picture by the gun's name, and nothing for a gun without one", () => {
  expect(gunPictureUrl(" practice RIFLE ")).toBe("/assets/practice-rifle.png");
  expect(gunPictureUrl("Practice Pistol")).toBeUndefined();
  expect(gunPictureUrl("Invented Gun")).toBeUndefined();
});
