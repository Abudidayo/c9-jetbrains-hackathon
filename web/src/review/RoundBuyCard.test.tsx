import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import type { ApiResult } from "../api/useApi";
import { RoundBuyCard } from "./RoundBuyCard";

type Economy = components["schemas"]["Economy"];
type PlayerLoadout = components["schemas"]["PlayerLoadout"];

afterEach(cleanup);

// Invented teams, players and buys, for the tests only.
const teams = [
  { id: "south", name: "South", rounds_won: 1, missing: {} },
  { id: "north", name: "North", rounds_won: 2, missing: {} },
];
const colours = new Map([["north", "coach"], ["south", "opponent"]] as const);
const player = (id: string, name: string, more: Partial<PlayerLoadout> = {}): PlayerLoadout => ({
  player_id: id, name, agent: "Sova", guns: ["Vandal"], armor: 50, abilities: null, credits: 400, loadout_value: 3900,
  ultimate_points: 5, ultimate_ready: false, ultimate_points_needed: 8, missing: {}, ...more,
});
const economy = (buys: Economy["buys"], missing: Economy["missing"] = {}): ApiResult<Economy> => ({
  loading: false, error: null,
  data: {
    game_id: "g", team_ids: ["north", "south"], kinds: [], buys, missing, counted_over: "each team's total at the end of the buy phase, one entry per team per round",
    rule: { pistol_rounds: [1, 13], full_buy_from: 3900, half_buy_from: 2000, summary: "" },
  },
});
const buys: Economy["buys"] = [
  { team_id: "north", round_number: 7, side: "attacker", credits: 0, loadout_value: 19500, kind: "full buy", missing: {},
    players: [player("ana", "Ana"), player("bo", "Bo", { armor: null, guns: null, ultimate_ready: true })] },
  { team_id: "south", round_number: 7, side: "defender", credits: 0, loadout_value: null, kind: null,
    missing: { kind: "Invented reason the kind is unknown.", loadout_value: "Invented reason the value is missing." },
    players: [player("cy", "Cy", { ultimate_points: null })] },
];

function show(result: ApiResult<Economy>, returnToChip = vi.fn()) {
  render(<RoundBuyCard id="card" anchor={{ round: 7, left: 100, right: 130, top: 500, bottom: 530 }} economy={result} teams={teams}
    colours={colours} onPointerEnter={vi.fn()} onPointerLeave={vi.fn()} onBlur={vi.fn()} returnToChip={returnToChip} />);
  return screen.getByRole("region", { name: "Round 7 player loadouts" });
}

it("puts both teams face to face, the coach's team on the left, and never says who won", () => {
  const card = show(economy(buys));
  const [left, right] = card.querySelectorAll(".round-buy-team");
  expect(left).toHaveAttribute("data-team", "coach");
  expect(left).toHaveTextContent("North, Attack: Full buy19,500");
  expect(right).toHaveAttribute("data-team", "opponent");
  // Pairs by place in the list: Bo has no one across from them.
  const rows = card.querySelectorAll(".round-buy-row");
  expect(rows).toHaveLength(2);
  expect(rows[1].querySelector('.round-buy-side[data-side="right"]')).toHaveAttribute("data-missing");
  expect(card).not.toHaveTextContent(/\bwon\b|\bwin\b|\blost\b/i);
});

it("shows what is missing as missing, with the record's reason, never as zero", () => {
  const card = show(economy(buys));
  const right = card.querySelectorAll(".round-buy-team")[1];
  const head = within(right as HTMLElement);
  fireEvent.pointerOver(head.getByText("Kind unknown"));
  expect(document.querySelector(".round-buy-tip")).toHaveTextContent("Invented reason the kind is unknown.");
  fireEvent.pointerOver(head.getByText("Value not recorded"));
  expect(document.querySelector(".round-buy-tip")).toHaveTextContent("Invented reason the value is missing.");
  const bo = card.querySelectorAll(".round-buy-row")[1].querySelector('.round-buy-side[data-side="left"]')!;
  expect(bo).toHaveAccessibleName("Bo, Sova. gun not recorded, armor not recorded. Ultimate ready at barrier drop");
  const cy = card.querySelectorAll(".round-buy-row")[0].querySelector('.round-buy-side[data-side="right"]')!;
  expect(cy).toHaveAccessibleName(/Ultimate points not recorded/);
  expect(card).not.toHaveTextContent(/\b0\b/);
});

it("says why a round has no buys, while loading and when the buys could not be loaded", () => {
  expect(show(economy([]))).toHaveTextContent("Nothing was recorded for this team in round 7.");
  cleanup();
  expect(show(economy(null, { buys: "Invented reason there are no buys." }))).toHaveTextContent("Invented reason there are no buys.");
  cleanup();
  expect(show({ loading: true, error: null, data: null })).toHaveTextContent("Loading the buys...");
  cleanup();
  expect(show({ loading: false, error: new Error("Invented error."), data: null }))
    .toHaveTextContent("The buys could not be loaded. Invented error.");
});

it("goes back to its round with Escape or Tab", () => {
  const back = vi.fn();
  const card = show(economy(buys), back);
  fireEvent.keyDown(card, { key: "Escape" });
  fireEvent.keyDown(card, { key: "Tab" });
  expect(back).toHaveBeenCalledTimes(2);
});
