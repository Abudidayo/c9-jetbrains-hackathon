import { expect, it, vi } from "vitest";
import type { components } from "../../api/schema";
import { placeKey, savedPlaceProblem } from "./useUtilityState";
import { utilityView } from "./utilityView";

// No game art installed, as in CI: the agents come from the tracked catalog.
vi.mock(import("../../map/installedAssets"), () => ({ installedCatalog: undefined, installedImages: {} }));

type UtilityStats = components["schemas"]["UtilityStats"];
type UtilityChoice = components["schemas"]["UtilityChoice"];

// An invented answer with the service's tidied names: Bo played KAY/O and Cy used something first.
const place = { place: "A Site", status: "named" as const, use_count: 1, rounds_used: [] };
const row = (player_id: string, agent: string, ability_id: string) => ({
  team_id: "b", player_id, agent, ability_id, uses: [], sides: [],
  overall: { rounds_played: [], rounds_used: [{ game_id: "g", round_number: 1 }], rounds_unknown: [], use_count: 1,
    parts: [], usual_time: null, uses_untimed: 0, places: [place] },
});
const answer = {
  filters: { side: "attacker", part: null, team_id: null, player_id: null, ability: null },
  excluded_rounds: [], excluded_uses: [],
  players: [
    { team_id: "b", player_id: "cy", name: "Cy", agent: "Omen", rounds_without_inventory: [], missing: {} },
    { team_id: "b", player_id: "bo", name: "Bo", agent: "KAY/O", rounds_without_inventory: [], missing: {} },
  ],
  abilities: [row("cy", "Omen", "dark-cover"), row("bo", "KAY/O", "FRAG/ment"), row("bo", "KAY/O", "ZERO/point")],
} as unknown as UtilityStats;

// A snapshot saved before the service tidied the names, with the agent and the ability as the file spelled them.
const saved = (agent: string, ability_id: string): UtilityChoice => ({
  side: "attacker", part: null, team_id: "b", player_id: "bo", agent, ability_id, place: placeKey(place),
});
const view = (choice: UtilityChoice) => utilityView(answer, {
  teamId: "b", player: { playerId: "bo", agent: choice.agent }, abilityId: choice.ability_id ?? undefined,
  keptPlace: choice.place ?? undefined, pointedPlace: undefined,
}, "b");

it("finds a saved player and ability when the file spelled them another way", () => {
  const choice = saved("kayo", "zero-point");
  const shown = view(choice);
  expect(shown.player?.player_id).toBe("bo");
  expect(shown.playerNotFound).toBe(false);
  expect(shown.ability?.row.ability_id).toBe("ZERO/point");
  expect(shown.abilityNotFound).toBeUndefined();
  expect(shown.keptPlace).toBe(placeKey(place));
  expect(savedPlaceProblem(choice, answer, "b")).toBeNull();
});

it("still says so when the saved player played another agent or has no such ability", () => {
  expect(view(saved("Viper", "zero-point")).playerNotFound).toBe(true);
  expect(savedPlaceProblem(saved("Viper", "zero-point"), answer, "b")).toBe("The saved place isn't in the attack records.");
  expect(view(saved("KAY/O", "flash-drive")).abilityNotFound).toBe("FLASH/drive");
});
