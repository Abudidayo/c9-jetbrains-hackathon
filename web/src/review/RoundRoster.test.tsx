import "@testing-library/jest-dom/vitest";
import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import { abilityInfo } from "../map/abilities";
import { RoundRoster } from "./RoundRoster";

// Invented installed game data from before ability names were installed: it names Jett, by the ID the bundled catalog
// uses, but has no abilities for her.
vi.mock(import("../map/installedAssets"), () => ({
  installedCatalog: { maps: [], agents: [{ id: "add6443a-41bd-e414-f6ad-e58d267f4e95", name: "Jett" }] },
  installedImages: {},
}));

// An invented round with one invented player.
const team: components["schemas"]["Team"] = { id: "a", name: "South", rounds_won: null, missing: {} };
const round: components["schemas"]["Round"] = {
  number: 1, started_at: "2030-01-01T12:00:00Z", ended_at: "2030-01-01T12:00:10Z", end_reason: null,
  winner_team_id: null, score_after: null, missing: {},
  teams: [{ team_id: "a", side: "attacker", credits: null, loadout_value: null, missing: {} }],
};
const lark: components["schemas"]["PlayerSample"] = {
  player_id: "lark", name: "Lark", agent: "Jett", team_id: "a", position: null, at: "2030-01-01T12:00:00Z",
  previous_event_at: null, alive: true, abilities: [{ id: "cloudburst", charges: 2, missing: {} }], missing: {},
};

it("names an ability from the bundled catalog when the installed game data has none, as Utility does", () => {
  render(<RoundRoster round={round} frame={{ players: [lark], spike: { kind: "unknown" } }} teams={[team]}
    colours={new Map([["a", "coach"]])} seconds={0} duration={10} hasSamples loading={false} />);

  const roster = within(screen.getByRole("list", { name: "Ability charges for Lark" }));
  expect(abilityInfo("Jett", "cloudburst").name).toBe("Cloudburst");
  expect(roster.getByTitle("Cloudburst, 2 charges left")).toHaveTextContent("Cloudburst 2");
});
