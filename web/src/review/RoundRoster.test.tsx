import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import { abilityInfo } from "../map/abilities";
import { RoundRoster } from "./RoundRoster";

// Invented installed game data from before ability names were installed: it names Jett, by the ID the bundled catalog
// uses, but has no abilities for her.
vi.mock(import("../map/installedAssets"), () => ({
  installedCatalog: { maps: [], agents: [{ id: "add6443a-41bd-e414-f6ad-e58d267f4e95", name: "Jett" }] },
  installedImages: {},
}));

afterEach(cleanup);

// An invented round with one invented player.
const team: components["schemas"]["Team"] = { id: "a", name: "South", rounds_won: null, missing: {} };
const round: components["schemas"]["Round"] = {
  number: 1, started_at: "2030-01-01T12:00:00Z", ended_at: "2030-01-01T12:00:10Z", end_reason: null,
  winner_team_id: null, score_after: null, missing: {},
  teams: [{ team_id: "a", side: "attacker", credits: null, loadout_value: null, missing: {} }],
};
const lark: components["schemas"]["PlayerSample"] = {
  player_id: "lark", name: "Lark", agent: "Jett", team_id: "a", position: null, at: "2030-01-01T12:00:00Z",
  previous_event_at: null, alive: true, weapon: null, abilities: [{ id: "cloudburst", charges: 2, missing: {} }], missing: {},
};

function showAbilities(...ids: string[]) {
  const abilities = ids.map(id => ({ id, charges: 2, missing: {} }));
  render(<RoundRoster round={round} frame={{ players: [{ ...lark, abilities }], spike: { kind: "unknown" } }} teams={[team]}
    colours={new Map([["a", "coach"]])} seconds={0} duration={10} hasSamples loading={false} />);
  return within(screen.getByRole("list", { name: "Ability charges for Lark" }));
}

it("names an ability from the bundled catalog when the installed game data has none, as Utility does", () => {
  const roster = showAbilities("cloudburst");
  expect(abilityInfo("Jett", "cloudburst").name).toBe("Cloudburst");
  expect(roster.getByTitle("Cloudburst, 2 charges left")).toHaveTextContent("Cloudburst 2");
});

it.each([
  ["some, by name", ["cloudburst"], "No record: Updraft, Tailwind, Blade Storm"],
  ["some, by key", ["ability2", "Ultimate"], "No record: Cloudburst, Updraft"],
  ["all", ["grenade", "updraft", "tailwind", "blade_storm"], undefined],
  // The unknown ability could be any of the others.
  ["one the catalog doesn't have", ["cloudburst", "mystery"], undefined],
])("names the agent's abilities without a record when the match data has %s", (_, ids, expected) => {
  const items = showAbilities(...ids).getAllByRole("listitem").map(item => item.textContent);
  expect(items).toHaveLength(ids.length + (expected ? 1 : 0));
  if (expected) expect(items.at(-1)).toBe(expected);
});
