import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import type { ApiResult } from "../api/useApi";
import { RoundChoices } from "./RoundChoices";

afterEach(cleanup);

// Invented teams, rounds, players and buys, for the tests only.
const teams = [
  { id: "north", name: "North", rounds_won: 2, missing: {} },
  { id: "south", name: "South", rounds_won: 0, missing: {} },
];
const detail = {
  game: { ...inventedGame, teams },
  rounds: [1, 2].map((number) => ({
    number, started_at: null, ended_at: null, winner_team_id: "north", end_reason: null,
    score_after: [{ team_id: "north", rounds_won: number }, { team_id: "south", rounds_won: 0 }],
    teams: teams.map(({ id }) => ({ team_id: id, side: id === "north" ? "attack" : "defense", credits: null, loadout_value: null, missing: {} })),
    missing: {},
  })),
  missing: {},
} satisfies components["schemas"]["GameDetail"];
const player = (id: string): components["schemas"]["PlayerLoadout"] => ({
  player_id: id, name: id, agent: "Sova", guns: ["Vandal"], armor: 50, abilities: null, credits: 400, loadout_value: 3900,
  ultimate_points: 5, ultimate_ready: false, ultimate_points_needed: 8, missing: {},
});
const economy: ApiResult<components["schemas"]["Economy"]> = {
  loading: false, error: null,
  data: {
    game_id: "g", team_ids: ["north", "south"], kinds: [], missing: {}, counted_over: "each team's total at the end of the buy phase, one entry per team per round",
    rule: { pistol_rounds: [1, 13], full_buy_from: 3900, half_buy_from: 2000, summary: "" },
    buys: [1, 2].flatMap((round_number) => teams.map(({ id }) => ({
      team_id: id, round_number, side: id === "north" ? "attacker" : "defender", credits: 0, loadout_value: 3900,
      kind: "full buy", missing: {}, players: [player(`${id}-${round_number}`)],
    }))),
  },
};

it("keeps the keyboard in a round's card when the mouse passes over another round", async () => {
  const user = userEvent.setup();
  const selectRound = vi.fn();
  render(<RoundChoices detail={detail} colours={new Map([["north", "coach"], ["south", "opponent"]])} selected={1}
    showResult selectRound={selectRound} economy={economy} />);
  const [first, second] = screen.getAllByRole("radio");
  act(() => first.focus());
  await user.keyboard("{Enter}");
  const card = await screen.findByRole("region", { name: "Round 1 player loadouts" });
  await waitFor(() => expect(card).toHaveFocus());
  await user.keyboard("{ArrowDown}");
  const inCard = document.activeElement;
  expect(card).toContainElement(inCard as HTMLElement);
  expect(inCard).not.toBe(card);

  await user.hover(second.parentElement!);
  await user.unhover(second.parentElement!);
  await new Promise((done) => setTimeout(done, 300));
  expect(screen.getByRole("region", { name: "Round 1 player loadouts" })).toContainElement(inCard as HTMLElement);
  expect(inCard).toHaveFocus();
  // The arrow keys still move inside the card, never to another round.
  await user.keyboard("{ArrowRight}");
  expect(selectRound).not.toHaveBeenCalled();
  expect(screen.getByRole("region", { name: "Round 1 player loadouts" })).toContainElement(document.activeElement as HTMLElement);
});

it("uses the Escape that closes a round's card, so nothing else closes on the same key", async () => {
  const user = userEvent.setup();
  render(<RoundChoices detail={detail} colours={new Map([["north", "coach"], ["south", "opponent"]])} selected={1}
    showResult selectRound={vi.fn()} economy={economy} />);
  const [first] = screen.getAllByRole("radio");
  await user.hover(first.parentElement!);
  expect(await screen.findByRole("region", { name: "Round 1 player loadouts" })).toBeVisible();
  // False when something used the key.
  expect(fireEvent.keyDown(first, { key: "Escape" })).toBe(false);
  expect(screen.queryByRole("region", { name: "Round 1 player loadouts" })).toBeNull();
  expect(fireEvent.keyDown(first, { key: "Escape" })).toBe(true);
});

it("scrolls the list to the round the focus goes along to, when another round is chosen by a key", () => {
  const colours = new Map([["north", "coach"], ["south", "opponent"]] as const);
  const choices = (selected: number) => (
    <div data-testid="list" style={{ overflowY: "auto" }}>
      <RoundChoices detail={detail} colours={colours} selected={selected} showResult selectRound={vi.fn()} economy={economy} />
    </div>
  );
  const { rerender } = render(choices(1));
  // jsdom lays nothing out: a list 100 px high, scrolled to the top, with round 2 below its edge.
  const list = screen.getByTestId("list");
  let scrollTop = 0;
  Object.defineProperties(list, {
    scrollHeight: { value: 300 }, clientHeight: { value: 100 }, clientTop: { value: 0 },
    scrollTop: { get: () => scrollTop, set: (value: number) => { scrollTop = value; } },
  });
  list.getBoundingClientRect = () => new DOMRect(0, 0, 200, 100);
  const second = screen.getAllByRole("radio")[1];
  second.parentElement!.getBoundingClientRect = () => new DOMRect(0, 110 - scrollTop, 36, 36);
  act(() => screen.getAllByRole("radio")[0].focus());
  rerender(choices(2));
  expect(second).toHaveFocus();
  // Its bottom, 146 px down, and 6 px of room for the focus ring.
  expect(scrollTop).toBe(52);
});
