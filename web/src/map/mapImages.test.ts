import { afterEach, expect, it, vi } from "vitest";
import { agentPortraitUrl, mapImageUrl } from "./mapImages";
import snapshot from "./data/map-metadata.json";

afterEach(() => vi.unstubAllEnvs());

it("resolves installed art locally, and returns undefined when a file is absent", () => {
  const files = import.meta.glob("./game-assets/*/*.png");
  const map = snapshot.maps.find(map => map.name === "Ascent")!;
  const agent = snapshot.agents.find(agent => agent.name === "KAY/O")!;
  const cases = [
    [`minimap/${map.id}`, mapImageUrl(" AsCeNt ")],
    [`card/${map.id}`, mapImageUrl("ascent", "card")],
    [`portrait/${agent.id}`, agentPortraitUrl("kay-o")],
  ] as const;
  for (const [path, url] of cases) {
    if (`./game-assets/${path}.png` in files) {
      expect(url).toBeTruthy();
      expect(new URL(url!, location.origin).origin).toBe(location.origin);
    } else {
      expect(url).toBeUndefined();
    }
  }
  expect(agentPortraitUrl(agent.id)).toBe(agentPortraitUrl("KAY/O"));
  expect(mapImageUrl("https://example.org/invented.png")).toBeUndefined();
  expect(agentPortraitUrl("https://example.org/invented.png")).toBeUndefined();
  vi.stubEnv("VITE_MAP_IMAGES", "off");
  expect(mapImageUrl("Ascent")).toBeUndefined();
});
