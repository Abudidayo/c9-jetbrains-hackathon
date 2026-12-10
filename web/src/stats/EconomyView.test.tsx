import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { EconomyView } from "./EconomyView";
import { chartTop, runs } from "./economy";

type Economy = components["schemas"]["Economy"];
type TeamBuy = components["schemas"]["TeamBuy"];

// Invented teams and numbers. The chart reads `kind` and `rule` from the response, so these carry their own.
const game = {
  ...inventedGame,
  teams: [
    { id: "a", name: "North", rounds_won: 13, missing: {} },
    { id: "b", name: "South", rounds_won: 4, missing: {} },
  ],
};

function buy(round: number, team: "a" | "b", loadout: number | null, kind: TeamBuy["kind"], extra: Partial<TeamBuy> = {}) {
  return {
    round_number: round, team_id: team, side: team === "a" ? "attack" : "defense",
    credits: 3200, loadout_value: loadout, kind,
    missing: loadout === null ? { loadout_value: "No loadout value was recorded for this round." } : {},
    ...extra,
  } satisfies TeamBuy;
}

function economy(buys: TeamBuy[] | null, extra: Partial<Economy> = {}): Economy {
  return {
    game_id: game.id,
    counted_over: "each team's total at the end of the buy phase, one entry per team per round",
    rule: { pistol_rounds: [1, 13], full_buy_from: 17500, half_buy_from: 10000, summary: "Invented rule summary." },
    kinds: ["pistol", "full buy", "half buy", "eco"],
    team_ids: ["a", "b"],
    buys,
    missing: buys === null ? { buys: "No round records were available for this game." } : {},
    ...extra,
  };
}

const buys = [
  buy(1, "a", 3900, "pistol"), buy(1, "b", 4000, "pistol"),
  buy(2, "a", 21000, "full buy"), buy(2, "b", 9000, "eco"),
  buy(3, "a", 12000, "half buy"), buy(3, "b", null, null),
  buy(4, "a", 25500, "full buy"), buy(4, "b", 18000, "full buy"),
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(response: Response | Economy, props: { blueTeamId?: string; selectedRound?: number } = {}) {
  const fetchMock = vi.fn(async () => response instanceof Response ? response : Response.json(response));
  vi.stubGlobal("fetch", fetchMock);
  const onSelectRound = vi.fn();
  render(<EconomyView game={game} onSelectRound={onSelectRound} {...props} />);
  return { onSelectRound, fetchMock, user: userEvent.setup() };
}

it("asks the service for this game's economy", async () => {
  const { fetchMock } = open(economy(buys));
  await screen.findByRole("group", { name: "Choose a round" });
  expect(fetchMock).toHaveBeenCalledWith(`/api/games/${encodeURIComponent(game.id)}/stats/economy`, expect.anything());
});

it("shows what the numbers were counted over and the rule in plain words", async () => {
  open(economy(buys));
  expect(await screen.findByText(/Counted over: each team's total at the end of the buy phase/)).toBeVisible();
  const rule = screen.getByText("How each round is named").closest("details")!;
  expect(within(rule).getByText("Invented rule summary.")).toBeInTheDocument();
});

it("names each round's kind from the response, not from the value", async () => {
  // 21,000 would be a full buy by today's rule. The response says half buy, so the view repeats that.
  open(economy([buy(2, "a", 21000, "half buy"), buy(2, "b", 9000, "full buy")]));
  const round = await screen.findByRole("button", { name: /^Round 2\./ });
  expect(round).toHaveAccessibleName("Round 2. North: 21,000, half buy. South: 9,000, full buy.");
});

it("gives every round a button that reports the chosen round", async () => {
  const { onSelectRound, user } = open(economy(buys), { selectedRound: 2 });
  const rounds = await screen.findAllByRole("button", { name: /^Round \d/ });
  expect(rounds).toHaveLength(4);
  expect(rounds[1]).toHaveAttribute("aria-pressed", "true");
  expect(rounds[0]).toHaveAttribute("aria-pressed", "false");
  await user.click(rounds[2]);
  expect(onSelectRound).toHaveBeenCalledWith(3);
});

it("shows a missing value as not recorded and breaks the line instead of dropping to zero", async () => {
  open(economy([
    ...buys,
    buy(5, "a", 20000, "full buy"), buy(5, "b", 19000, "full buy"),
    buy(6, "a", 20000, "full buy"), buy(6, "b", 19000, "full buy"),
  ]));
  const container = document.body;
  const round3 = await screen.findByRole("button", { name: /^Round 3\./ });
  expect(round3).toHaveAccessibleName("Round 3. North: 12,000, half buy. South: not recorded.");
  expect(round3.querySelectorAll(".economy-point")).toHaveLength(1);
  expect(container.querySelectorAll('.economy-line[data-team="opponent"]')).toHaveLength(2);
  expect(container.querySelector('.economy-line[data-team="coach"]')).toBeInTheDocument();
});

it("gives each team a block for the chosen round with team totals and says player buys are not recorded", async () => {
  open(economy(buys), { selectedRound: 3 });
  const north = await screen.findByRole("region", { name: "North bought, round 3" });
  expect(within(north).getByText("Half buy")).toBeVisible();
  expect(within(north).getByText("12,000")).toBeVisible();
  expect(within(north).getByText("3,200")).toBeVisible();
  expect(within(north).getByText("Attack")).toBeVisible();
  expect(within(north).getByText("Player buys not recorded.")).toBeVisible();

  const south = screen.getByRole("region", { name: "South bought, round 3" });
  expect(within(south).getByText("Not named")).toBeVisible();
  expect(within(south).getAllByText("Not recorded")[0]).toBeVisible();
  expect(within(south).getByText("No loadout value was recorded for this round.")).toBeVisible();
  expect(within(south).queryByText("0")).not.toBeInTheDocument();
});

it("asks the coach to choose a round when none is chosen", async () => {
  open(economy(buys));
  expect(await screen.findByText("Choose a round on the chart to see what each team bought.")).toBeVisible();
  expect(screen.queryByRole("region", { name: /bought/ })).not.toBeInTheDocument();
});

it("colours the coach's team blue and the other team red, and marks them with different shapes", async () => {
  open(economy(buys), { blueTeamId: "b" });
  const container = document.body;
  await screen.findByRole("group", { name: "Choose a round" });
  const legend = screen.getByRole("list", { name: "Team colours" });
  expect(within(legend).getByText("South").closest("[data-team]")).toHaveAttribute("data-team", "coach");
  expect(within(legend).getByText("North").closest("[data-team]")).toHaveAttribute("data-team", "opponent");
  expect(container.querySelectorAll('.economy-point[data-team="coach"]').length).toBeGreaterThan(0);
});

it("never shows who won a round", async () => {
  open(economy(buys), { selectedRound: 2 });
  await screen.findByRole("region", { name: /North bought/ });
  expect(screen.queryByText(/won|winner|lost|win rate/i)).not.toBeInTheDocument();
});

it("shows why a game without round records has no chart", async () => {
  open(economy(null));
  expect(await screen.findByText("No round records were available for this game.")).toBeVisible();
  expect(screen.queryByRole("group", { name: "Choose a round" })).not.toBeInTheDocument();
});

it("shows the service message when the economy cannot be loaded", async () => {
  open(Response.json({ detail: "The match feed could not be read." }, { status: 503 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the economy. The match feed could not be read.");
});

it("keeps the chart from 0 to 28,000 and stretches it for a higher value", () => {
  expect(chartTop([0, 27999, null])).toBe(28000);
  expect(chartTop([null, null])).toBe(28000);
  expect(chartTop([30500, 2000])).toBe(32000);
});

it("splits a line at every value that was not recorded", () => {
  const values = [1, 2, null, 4, null, null, 7, 8];
  expect(runs(values, (value) => value !== null)).toEqual([[1, 2], [4], [7, 8]]);
});
