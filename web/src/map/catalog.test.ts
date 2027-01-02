import { expect, it, vi } from "vitest";
import { agentDisplayName, sameAgent } from "./catalog";

// No game art installed, as in CI: the agents come from the tracked catalog.
vi.mock(import("./installedAssets"), () => ({ installedCatalog: undefined, installedImages: {} }));

it("names an agent from its name or its ID in the installed game data", () => {
  expect(agentDisplayName("Omen")).toBe("Omen");
  expect(agentDisplayName(" omen ")).toBe("Omen");
  expect(agentDisplayName("8e253930-4c05-31dd-1b6c-968525494517")).toBe("Omen");
  expect(agentDisplayName("8E253930-4C05-31DD-1B6C-968525494517")).toBe("Omen");
});

it("keeps a name it does not know, but never shows an ID as a name", () => {
  expect(agentDisplayName("Newcomer")).toBe("Newcomer");
  expect(agentDisplayName("00000000-1111-2222-3333-444444444444")).toBeUndefined();
  expect(agentDisplayName("  ")).toBeUndefined();
  expect(agentDisplayName(null)).toBeUndefined();
});

it("knows an agent by any recorded spelling or ID", () => {
  expect(sameAgent("kayo", "KAY/O")).toBe(true);
  expect(sameAgent("8e253930-4c05-31dd-1b6c-968525494517", "Omen")).toBe(true);
  expect(sameAgent("new-comer", "Newcomer")).toBe(true);
  expect(sameAgent("Omen", "Viper")).toBe(false);
  // A blank agent is an unknown one, as the service now gives it.
  expect(sameAgent(" ", null)).toBe(true);
  expect(sameAgent("Omen", null)).toBe(false);
  // Without Latin letters there is no key to compare by, so only the same text is the same agent.
  expect(sameAgent("影", "影")).toBe(true);
  expect(sameAgent("影", "光")).toBe(false);
});
