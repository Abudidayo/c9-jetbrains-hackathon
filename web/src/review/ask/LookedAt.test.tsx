import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { components } from "../../api/schema";
import { LookedAt, NotLookedAt, type LookChoice } from "./LookedAt";

type Schemas = components["schemas"];

// Invented games and rounds.
const game = (game_id: string, date: string | null, map = "Ascent"): Schemas["GameLabel"] =>
  ({ game_id, date, map, team_one: "Sentinels", team_two: null, source: "invented", missing: {} });
const open: Schemas["LookedAt"] = {
  game: game("open", "2030-11-14"), opponent: "100 Thieves", this_game: true, weaker: false, round_count: 2,
};
const paper: Schemas["LookedAt"] = {
  game: game("paper.1", "2030-10-30"), opponent: "Paper Rex", this_game: false, weaker: false, round_count: 1,
};
const haven: Schemas["LookedAt"] = {
  game: game("haven", null, "Haven"), opponent: null, this_game: false, weaker: true, round_count: null,
  problem: "The match file could not be read.",
};
const answer = (parts: Partial<Schemas["Answer"]>): Schemas["Answer"] => ({ status: "answered", left_out: false, ...parts });
const plain: LookChoice = { leave_out: [] };

afterEach(cleanup);

it("lists the games an answer read, and asks again without one that is taken out", async () => {
  const askAgain = vi.fn();
  render(<LookedAt mapName="Ascent" answer={answer({ looked_at: [open, paper, haven] })} choice={{ look: "other_maps", leave_out: ["old"] }}
    askAgain={askAgain} />);

  const items = within(screen.getByRole("list", { name: "Looked at" })).getAllByRole("listitem");
  expect(items.map(item => item.textContent)).toEqual([
    "This game, 14 Nov2 rounds",
    "vs Paper Rex, 30 Oct1 round",
    "Sentinels vs unnamed team, date not recorded, Haven (weaker evidence)The match file could not be read.",
  ]);
  expect(within(items[0]).queryByRole("button")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Leave out vs Paper Rex, 30 Oct" }));
  expect(askAgain).toHaveBeenLastCalledWith({ look: "other_maps", leave_out: ["old", "paper.1"] });
  // The maps of one series share the opponent and the date.
  expect(screen.getByRole("button", { name: "Leave out Sentinels vs unnamed team, date not recorded, Haven" })).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: "This game only" }));
  expect(askAgain).toHaveBeenLastCalledWith({ look: "this_game", leave_out: ["old"] });
});

it("has no strip when only the open game was read, and can't be changed while an answer is on its way", () => {
  const { container, rerender } = render(<LookedAt mapName="Ascent" answer={answer({ looked_at: [open] })} choice={plain} askAgain={vi.fn()} />);
  expect(container).toBeEmptyDOMElement();
  rerender(<LookedAt mapName="Ascent" answer={answer({ looked_at: [open, paper] })} choice={plain} />);
  for (const button of screen.getAllByRole("button")) expect(button).toBeDisabled();
  // A team that isn't in the open game: there is nothing to narrow back to.
  rerender(<LookedAt mapName="Ascent" answer={answer({ looked_at: [paper] })} choice={plain} askAgain={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "This game only" })).toBeNull();
});

it("names what was not looked at, with a button only for what can be read", async () => {
  const askAgain = vi.fn();
  const left = [
    { kind: "older", text: "Sentinels in older games on Ascent", game_ids: ["old"], look: null },
    { kind: "other_maps", text: "Sentinels on other maps", game_ids: ["haven"], look: "other_maps" },
    { kind: "removed", text: "Games you removed", game_ids: ["paper.1"], look: null },
  ] satisfies Schemas["NotLookedAt"][];
  render(<NotLookedAt answer={answer({ not_looked_at: left })} choice={{ look: "same_map", leave_out: ["paper.1"] }}
    askAgain={askAgain} />);

  const [older, others, removed] = screen.getAllByRole("listitem");
  expect(older).toHaveTextContent("Not looked at: Sentinels in older games on Ascent");
  expect(within(older).queryByRole("button")).toBeNull();
  await userEvent.click(within(others).getByRole("button", { name: "Include - weaker evidence" }));
  expect(askAgain).toHaveBeenLastCalledWith({ look: "other_maps", leave_out: ["paper.1"] });
  await userEvent.click(within(removed).getByRole("button", { name: "Put back" }));
  expect(askAgain).toHaveBeenLastCalledWith({ look: "same_map", leave_out: [] });
});
