import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { BuyLevels } from "./BuyLevels";
import { EconomyView } from "./EconomyView";
import { roundAxis } from "./economy";
import type { StatsViewProps } from "./useStatsState";

type Economy = components["schemas"]["Economy"];
type TeamBuy = components["schemas"]["TeamBuy"];

// Invented teams and numbers. The chart reads `kind` and `rule` from the response, so these carry their own.
const north = { id: "a", name: "North", rounds_won: 13, missing: {} };
const south = { id: "b", name: "South", rounds_won: 4, missing: {} };

function buy(round: number, team: "a" | "b", loadout: number | null, kind: TeamBuy["kind"], extra: Partial<TeamBuy> = {}) {
  return {
    round_number: round, team_id: team, side: team === "a" ? "attack" : "defense",
    credits: 3200, loadout_value: loadout, players: null, kind,
    missing: loadout === null ? { loadout_value: "No loadout value was recorded for this round." } : {},
    ...extra,
  } satisfies TeamBuy;
}

function economy(buys: TeamBuy[] | null, extra: Partial<Economy> = {}): Economy {
  return {
    game_id: inventedGame.id,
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

// A real team's logo, installed.
vi.mock(import("../../teams/installedLogos"), () => ({ installedTeamLogos: { "188": "/logos/cloud9.png" } }));
// Gun pictures as if only the Vandal's were installed, whatever this machine has.
vi.mock(import("../../map/mapImages"), async (actual) => ({
  ...await actual(),
  gunPictureUrl: (name: string) => name === "Vandal" ? "/guns/vandal.png" : undefined,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

interface Options {
  /** What the coach's team is. The opponent is the other one. */
  coach?: typeof north;
  opponent?: typeof north;
  selectedRound?: number;
  /** Rounds the round bar lists. */
  roundNumbers?: number[];
  /** Who won each round, by round number. A round left out has no winner recorded. */
  winners?: Record<number, string>;
}

function open(response: Economy | Error | "loading", options: Options = {}) {
  const { coach = north, opponent = south, selectedRound, roundNumbers = [1, 2, 3, 4], winners = {} } = options;
  const selectRound = vi.fn();
  const result = response === "loading" ? { loading: true, error: null, data: null }
    : response instanceof Error ? { loading: false, error: response, data: null }
    : { loading: false, error: null, data: response };
  const props = (selected: number | undefined) => ({
    gameId: inventedGame.id,
    rounds: roundNumbers.map((number) => ({
      number, started_at: null, ended_at: null, winner_team_id: winners[number] ?? null, end_reason: null, teams: [], score_after: null,
      missing: {},
    })),
    coachTeam: coach, opponentTeam: opponent, selectedRound: selected, selectRound, watch: vi.fn(),
    state: {
      view: "Economy", setView: vi.fn(), openPair: undefined, setOpenPair: vi.fn(),
      duels: { loading: true, error: null, data: null }, economy: result,
    },
  }) as unknown as StatsViewProps;
  const { rerender } = render(<EconomyView {...props(selectedRound)} />);
  return {
    selectRound,
    user: userEvent.setup(),
    /** The round bar chose another round. */
    choose: (next: number | undefined) => rerender(<EconomyView {...props(next)} />),
  };
}

const chart = () => screen.getByRole("group", { name: "Every round's buys: choose a round" });
const round = (number: number) => within(chart()).getByLabelText(new RegExp(`^Round ${number}\\.`));
const cells = (number: number) => [...round(number).querySelectorAll<HTMLElement>(".economy-cell")];
const cellText = (number: number) => cells(number).map((cell) => cell.textContent);

it("shows what the numbers were counted over on the page, not only to a screen reader", () => {
  open(economy(buys));
  const counted = screen.getByText(/Counted over: each team's total at the end of the buy phase/);
  expect(counted).toBeVisible();
  expect(counted.closest(".sr-only")).toBeNull();
  expect(counted).toHaveClass("economy-counted");
});

it("names the buy levels and the rule in plain words on the Buy levels card", async () => {
  const user = userEvent.setup();
  render(<BuyLevels rule={{ pistol_rounds: [1, 13], full_buy_from: 20000, half_buy_from: 12000, summary: "Invented rule summary." }} />);
  const button = screen.getByRole("button", { name: "Buy levels" });
  expect(button).toHaveAttribute("aria-expanded", "false");
  await user.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  const card = screen.getByRole("region", { name: "Buy levels" });
  expect(card).toHaveAttribute("data-open");
  // The bounds the service's rule draws, in the board's words: whole credits, so a half buy ends one below a full buy.
  expect(card).toHaveTextContent("Full buy20,000 or moreRifles or an Operator, heavy armor, full abilities.");
  expect(card).toHaveTextContent("Half buy12,000 to 19,999SMGs, shotguns or a Marshal, light armor.");
  expect(card).toHaveTextContent("EcoUnder 12,000Pistols, little or no armor. Saving credits.");
  expect(card).toHaveTextContent("Pistol rounds (1 and 13) are their own level, whatever the value.");
  // From the heading, no level stands out.
  expect(card).not.toHaveAttribute("data-level");
  expect(card).toHaveTextContent("at barrier drop, saved and gifted gear included");
  await user.keyboard("{Escape}");
  expect(button).toHaveAttribute("aria-expanded", "false");
});

it("opens from the keyboard and Escape closes it again while the button keeps focus", async () => {
  const user = userEvent.setup();
  render(<BuyLevels rule={{ pistol_rounds: [1, 13], full_buy_from: 20000, half_buy_from: 12000, summary: "Invented rule summary." }} />);
  const button = screen.getByRole("button", { name: "Buy levels" });
  const card = screen.getByRole("region", { name: "Buy levels" });
  await user.tab();
  expect(button).toHaveFocus();
  // The card is shown only by its open state, which is the one source, however the button was reached.
  await user.keyboard("{Enter}");
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(card).toHaveAttribute("data-open");
  await user.keyboard("{Escape}");
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(card).not.toHaveAttribute("data-open");
});

it("shows the card only by its open state, so Escape closes it even under the pointer", () => {
  const statsCss = readFileSync(resolve(process.cwd(), "src/review/stats/stats.css"), "utf8");
  const revealing = statsCss.split("}").filter((rule) => /\.buy-levels-card[^{]*\{[^}]*visibility:\s*visible/.test(`${rule}}`))
    .map((rule) => rule.split("{")[0].trim());
  expect(revealing).toEqual([".buy-levels-card[data-open]"]);
});

it("opens while the mouse is over it, and Escape closes it there until the mouse leaves", async () => {
  const user = userEvent.setup();
  render(<BuyLevels rule={{ pistol_rounds: [1, 13], full_buy_from: 20000, half_buy_from: 12000, summary: "Invented rule summary." }} />);
  const button = screen.getByRole("button", { name: "Buy levels" });
  const card = screen.getByRole("region", { name: "Buy levels" });
  await user.hover(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(card).toHaveAttribute("data-open");
  await user.unhover(button);
  expect(card).not.toHaveAttribute("data-open");
  // Escape closes a card the mouse opened while the focus is elsewhere, and it stays closed under the mouse.
  await user.hover(button);
  await user.keyboard("{Escape}");
  expect(card).not.toHaveAttribute("data-open");
  await user.unhover(button);

  // Clicked open, then Escape with the pointer still on the button: the button and the card both say closed.
  await user.hover(button);
  await user.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  await user.keyboard("{Escape}");
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(card).not.toHaveAttribute("data-open");
  // A click opens it again, and moving away from a card opened by a click leaves it open.
  await user.click(button);
  expect(card).toHaveAttribute("data-open");
  await user.unhover(button);
  expect(card).toHaveAttribute("data-open");
});

it("has no heading of its own, because the Stats switch names the view", () => {
  open(economy(buys), { selectedRound: 2 });
  expect(screen.queryByRole("heading", { name: "Economy" })).not.toBeInTheDocument();
});

it("shows a loading note and the service message when the economy cannot be loaded", () => {
  open("loading");
  expect(screen.getByRole("status")).toHaveTextContent("Loading economy...");
  cleanup();
  open(new Error("The match feed could not be read."));
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load the economy. The match feed could not be read.");
});

it("names each round's kind from the response, not from the value", () => {
  // 21,000 would be a full buy by today's rule. The response says half buy, so the view repeats that.
  open(economy([buy(2, "a", 21000, "half buy"), buy(2, "b", 9000, "full buy")]), { roundNumbers: [1, 2] });
  expect(round(2)).toHaveAccessibleName("Round 2. North: 21,000, half buy. South: 9,000, full buy.");
  expect(cellText(2)).toEqual(["Half21,000", "Full9,000"]);
});

it("gives every round a button that chooses that round", async () => {
  const { selectRound, user } = open(economy(buys), { selectedRound: 2 });
  const rounds = within(chart()).getAllByRole("button");
  expect(rounds).toHaveLength(4);
  expect(rounds[1]).toHaveAttribute("aria-pressed", "true");
  expect(rounds[0]).toHaveAttribute("aria-pressed", "false");
  await user.click(rounds[2]);
  expect(selectRound).toHaveBeenCalledWith(3);
});

it("keeps a column for a round with no entries, and says in both cells that it was not recorded", () => {
  open(economy([
    buy(1, "a", 20000, "full buy"), buy(1, "b", 19000, "full buy"),
    buy(2, "a", 20000, "full buy"), buy(2, "b", 19000, "full buy"),
    buy(4, "a", 20000, "full buy"), buy(4, "b", 19000, "full buy"),
  ]), { roundNumbers: [1, 2, 3, 4] });
  expect(within(chart()).getAllByRole("button")).toHaveLength(4);
  expect(round(3)).toHaveAccessibleName("Round 3. Not recorded.");
  expect(cellText(3)).toEqual(["Not recorded", "Not recorded"]);
  expect(cells(3).every((cell) => cell.hasAttribute("data-missing"))).toBe(true);
});

it("shows a missing value as not recorded in its own team's cell, never as an empty cell or a zero", () => {
  open(economy([
    buy(1, "a", 20000, "full buy"), buy(1, "b", null, null),
    // South has no entry at all in round 2, which is also a value that is not recorded.
    buy(2, "a", 12000, "half buy"),
    buy(3, "a", null, "pistol"), buy(3, "b", 4000, "pistol"),
  ]), { roundNumbers: [1, 2, 3] });
  const missing = (number: number) => cells(number).filter((cell) => cell.hasAttribute("data-missing")).map((cell) => cell.dataset.team);
  expect(missing(1)).toEqual(["opponent"]);
  expect(missing(2)).toEqual(["opponent"]);
  expect(missing(3)).toEqual(["coach"]);
  expect(cellText(1)).toEqual(["Full20,000", "Not namedNot recorded"]);
  expect(cellText(2)).toEqual(["Half12,000", "Not recorded"]);
  expect(cellText(3)).toEqual(["PistolNot recorded", "Pistol4,000"]);
  // A missing value is never filled, so it cannot be read as a small value.
  expect(cells(1)[1].style.getPropertyValue("--fill")).toBe("");
  expect(chart()).not.toHaveTextContent(/(^|\D)0(\D|$)/);
  // The column's name says the same in words.
  expect(round(1)).toHaveAccessibleName("Round 1. North: 20,000, full buy. South: not recorded.");
  expect(round(2)).toHaveAccessibleName("Round 2. North: 12,000, half buy. South: not recorded.");
  expect(round(3)).toHaveAccessibleName("Round 3. North: pistol round, value not recorded. South: 4,000, pistol round.");
});

it("keeps a column for rounds before the first one recorded and after the last the round bar lists", () => {
  open(economy([buy(3, "a", 12000, "half buy"), buy(3, "b", 9000, "eco")]), { roundNumbers: [1, 2, 3, 4] });
  expect(within(chart()).getAllByRole("button")).toHaveLength(4);
  expect(round(1)).toHaveAccessibleName("Round 1. Not recorded.");
  expect(round(4)).toHaveAccessibleName("Round 4. Not recorded.");
});

it("does not offer a round that nobody recorded and the round bar does not list", () => {
  open(economy([buy(1, "a", 12000, "half buy"), buy(1, "b", 9000, "eco"), buy(3, "a", 12000, "half buy")]), { roundNumbers: [1, 3] });
  expect(within(chart()).getAllByRole("button")).toHaveLength(2);
  expect(within(chart()).getByRole("img", { name: "Round 2. Not recorded." })).toBeInTheDocument();
});

it("fills each cell by its value, the fullest value filling it whole, and says what the fill means", () => {
  open(economy([
    buy(1, "a", 7000, "eco"), buy(1, "b", 14000, "half buy"),
    buy(2, "a", 21000, "full buy"), buy(2, "b", 28000, "full buy"),
  ]), { roundNumbers: [1, 2] });
  const fill = (number: number) => cells(number).map((cell) => Number(cell.style.getPropertyValue("--fill")));
  expect(fill(1)).toEqual([0.25, 0.5]);
  expect(fill(2)).toEqual([0.75, 1]);
  expect(screen.getByText(/The fuller the cell, the higher the value \(fullest: 28,000\)\./)).toBeVisible();
});

it("splits the rounds into halves at the second pistol round, each naming the teams' sides", () => {
  open(economy([
    buy(12, "a", 21000, "full buy"), buy(12, "b", 19000, "full buy"),
    buy(13, "a", 3900, "pistol", { side: "defense" }), buy(13, "b", 4000, "pistol", { side: "attack" }),
  ]), { roundNumbers: [12, 13] });
  const halves = within(chart()).getAllByRole("group");
  expect(halves.map((half) => half.getAttribute("aria-label"))).toEqual(["First half", "Second half"]);
  expect(halves[0]).toHaveTextContent("First half North on attack, South on defense");
  expect(halves[1]).toHaveTextContent("Sides swapSecond half North on defense, South on attack");
  expect(halves[0].querySelectorAll(".economy-round")).toHaveLength(12);
  expect(halves[1].querySelectorAll(".economy-round")).toHaveLength(1);
  cleanup();
  open(economy(buys));
  expect(within(chart()).getAllByRole("group")).toHaveLength(1);
  expect(chart()).not.toHaveTextContent("Sides swap");
});

it("keeps overtime out of the second half, with no sides named, as the teams swap every round", () => {
  open(economy([
    buy(24, "a", 21000, "full buy", { side: "defense" }), buy(24, "b", 19000, "full buy", { side: "attack" }),
    buy(25, "a", 21000, "full buy"), buy(25, "b", 19000, "full buy"),
    buy(26, "a", 21000, null, { side: "defense" }), buy(26, "b", 19000, "full buy", { side: "attack" }),
  ]), { roundNumbers: [24, 25, 26] });
  const groups = within(chart()).getAllByRole("group");
  expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual(["First half", "Second half", "Overtime"]);
  expect(groups[2]).toHaveTextContent("Overtime Sides swap every round");
  expect(groups[2].querySelectorAll(".economy-round")).toHaveLength(2);
  // A round whose kind can't be named says so in the same words in the cell and to a screen reader.
  const last = within(groups[2]).getByRole("button", { name: /^Round 26\. North: 21,000, not named/ });
  expect(last).toHaveTextContent("Not named21,000");
});

it("leaves a team's side out of a half's name when no round of the half recorded it", () => {
  open(economy([buy(1, "a", 3900, "pistol"), buy(1, "b", 4000, "pistol", { side: null })]), { roundNumbers: [1] });
  expect(within(chart()).getByRole("group")).toHaveTextContent(/^First half North on attack1/);
});

it("keeps the team names in view at the left while the rounds scroll sideways", () => {
  open(economy(buys));
  const labels = document.querySelector(".economy-labels")!;
  expect(labels).toHaveTextContent("RoundNNorthSSouth");
  const css = readFileSync(resolve(process.cwd(), "src/review/stats/economy.css"), "utf8");
  expect(css).toMatch(/\.economy-labels \{[^}]*position: sticky;[^}]*left: 0;/);
  expect(document.querySelector(".economy-scroll")).toHaveAttribute("data-scrolls-sideways");
});

it("gives each team one heading line for the chosen round with its side, kind and value, and marks missing values", () => {
  open(economy(buys), { selectedRound: 3 });
  const northBlock = screen.getByRole("region", { name: "North bought, round 3" });
  expect(within(northBlock).getByRole("heading", { level: 4 })).toHaveTextContent("North bought");
  expect(within(northBlock).getByText("Attack")).toBeVisible();
  expect(within(northBlock).getByText("Half buy")).toBeVisible();
  expect(within(northBlock).getByText("12,000")).toBeVisible();
  // The value says what it is on hover. As on the board, the heading leaves the credits to each player's row,
  // so with no player rows the team's credits are told in words below it.
  expect(within(northBlock).getByText("12,000").closest("[title]")).toHaveAttribute("title", expect.stringMatching(/^Value: .*barrier drop/));
  expect(within(northBlock).getByRole("heading", { level: 4 }).parentElement).not.toHaveTextContent("3,200");
  expect(within(northBlock).getByText("Player loadouts not recorded. The team had 3,200 credits left.")).toBeVisible();
  // The old block of facts under the heading is gone.
  expect(northBlock.querySelector("dl")).toBeNull();

  const southBlock = screen.getByRole("region", { name: "South bought, round 3" });
  expect(within(southBlock).getByText("Kind not named")).toBeVisible();
  expect(within(southBlock).getByText("Value not recorded")).toBeVisible();
  expect(within(southBlock).getByText("No loadout value was recorded for this round.")).toBeVisible();
  expect(within(southBlock).queryByText("0")).not.toBeInTheDocument();
});

it("keeps a row per player with what each column was counted over, and tells unknown from none", () => {
  open(economy([
    buy(2, "a", 21000, "full buy", { players: [
      // Invented ultimates: Kite holds 5 of 7 points, Bang's is ready, and Wren's points are not recorded.
      { player_id: "kite", name: "Kite", agent: "Jett", guns: ["Vandal"], armor: 50, loadout_value: 3800, credits: 900,
        missing: { abilities: "No ability report for this player." }, abilities: null,
        ultimate_points: 5, ultimate_points_needed: 7, ultimate_ready: false },
      { player_id: "bang", name: "Bang", agent: "Omen", guns: null, armor: null, loadout_value: null, credits: 400,
        missing: { guns: "No gun list.", armor: "No armor points.", loadout_value: "No value." }, abilities: [],
        ultimate_points: 7, ultimate_points_needed: 7, ultimate_ready: true },
      // The inventory lists no gun. Armor and abilities are recorded as none.
      { player_id: "wren", name: "Wren", agent: "Sage", guns: null, armor: 0, loadout_value: 0, credits: 800,
        missing: { guns: "Listed without a gun.", ultimate_points: "Invented: no ultimate points.",
          ultimate_points_needed: "Invented: never ready.",
          ultimate_ready: "Invented: no ultimate." }, abilities: [],
        ultimate_points: null, ultimate_points_needed: null, ultimate_ready: null },
    ] }),
  ]), { selectedRound: 2, roundNumbers: [2] });
  const table = screen.getByRole("table", { name: "North bought at barrier drop, round 2" });
  // As on the board, the column names are not on screen, but a screen reader still has them.
  expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent))
    .toEqual(["Player", "Guns", "Armor", "Abilities", "Value"]);
  for (const cell of within(table).getAllByRole("columnheader")) expect(cell.firstElementChild).toHaveClass("sr-only");
  expect(within(table).getAllByRole("row")).toHaveLength(4);
  const kite = within(within(table).getByRole("row", { name: /Kite/ }));
  // Without the heading row, each number says what it is: the armor has its shield and a hover, the value a hover.
  expect(kite.getByTitle("Armor at barrier drop: 50")).toHaveTextContent("50");
  expect(kite.getByTitle("Armor at barrier drop: 50").querySelector("svg.economy-shield")).not.toBeNull();
  expect(kite.getByText("3,800").closest("td")).toHaveAttribute("title", expect.stringMatching(/^Value: .*barrier drop/));
  const bang = within(within(table).getByRole("row", { name: /Bang/ }));
  // Bang's gun and armor are unknown, each with its reason; the abilities were recorded and there were none.
  expect(bang.getAllByText("unknown")).toHaveLength(2);
  expect(bang.getByTitle("No gun list.")).toHaveTextContent("unknown");
  expect(bang.getByTitle("No armor points.")).toHaveTextContent("Armor unknown");
  expect(bang.getByText("none")).toBeVisible();
  expect(bang.getByLabelText("Not recorded")).toHaveTextContent("-");
  expect(bang.queryByText("0")).not.toBeInTheDocument();
  const wren = within(within(table).getByRole("row", { name: /Wren/ }));
  // A player always holds a gun, so a gun is never none: Wren's is unknown, with the reason. The armor and abilities
  // were recorded as none, not as 0.
  expect(wren.getByTitle("Listed without a gun.")).toHaveTextContent("unknown");
  expect(wren.getAllByText("none")).toHaveLength(2);
  expect(wren.getByTitle("No armor at barrier drop")).toHaveTextContent("none");
  expect(within(within(table).getByRole("row", { name: /Kite/ })).getByTitle("No ability report for this player."))
    .toHaveTextContent("not recorded");
  // The ultimate in words: the points out of those it needs, ready, or a dash with the reason, never a 0.
  expect(kite.getByText("Ult 5/7")).toHaveAttribute("title", "Ultimate: 5 of 7 points");
  expect(bang.getByText("Ult ready")).toBeVisible();
  expect(wren.getByTitle("Invented: no ultimate points.")).toHaveTextContent("Ult -");
});

it("says the ultimate's points alone when the points it needs were never seen", () => {
  open(economy([
    buy(2, "a", 21000, "full buy", { players: [{
      player_id: "kite", name: "Kite", agent: "Jett", guns: ["Vandal"], armor: 50, loadout_value: 3800, credits: 900,
      missing: { ultimate_points_needed: "Invented: never ready this game." },
      abilities: [{ id: "cloudburst", charges: 2, missing: {} }, { id: "blade-storm", charges: 0, missing: {} }],
      ultimate_points: 3, ultimate_points_needed: null, ultimate_ready: false,
    }] }),
  ]), { selectedRound: 2, roundNumbers: [2] });
  const kite = within(screen.getByRole("row", { name: /Kite/ }));
  expect(kite.getByText("Ult 3")).toHaveAttribute("title", "3 ultimate points. Invented: never ready this game.");
  // The ultimate's own charge is not listed again among the abilities.
  expect(kite.queryByRole("img", { name: /Blade Storm/ })).not.toBeInTheDocument();
  expect(kite.getByRole("img", { name: "Cloudburst: 2" })).toBeVisible();
});

it("never says a player had no gun, even for an empty gun list", () => {
  open(economy([
    buy(2, "a", 21000, "full buy", { players: [
      // Invented: an old payload with an empty gun list, and a gun the app has no picture or price for.
      { player_id: "wren", name: "Wren", agent: "Sage", guns: [], armor: 0, loadout_value: 0, credits: 800,
        missing: {}, abilities: [], ultimate_points: 3, ultimate_points_needed: 7, ultimate_ready: false },
      { player_id: "moth", name: "Moth", agent: "Omen", guns: ["Invented Blaster", "Constructor"], armor: 25, loadout_value: 900,
        credits: 100, missing: {}, abilities: [], ultimate_points: 3, ultimate_points_needed: 7, ultimate_ready: false },
    ] }),
  ]), { selectedRound: 2, roundNumbers: [2] });
  const table = screen.getByRole("table", { name: "North bought at barrier drop, round 2" });
  const wren = within(within(table).getByRole("row", { name: /Wren/ }));
  expect(wren.getByTitle("No gun was recorded")).toHaveTextContent("unknown");
  const moth = within(within(table).getByRole("row", { name: /Moth/ }));
  expect(moth.getByTitle("Constructor")).toHaveTextContent("Constructor");
  expect(table).not.toHaveTextContent("NaN");
  expect(moth.getByTitle("Invented Blaster")).toHaveTextContent("Invented Blaster");
});

it("shows the selected round's equipment by player and distinguishes zero from unknown", () => {
  const { choose } = open(economy([
    buy(1, "a", 3900, "pistol"),
    buy(2, "a", 21000, "full buy", { players: [{
      player_id: "kite", name: "Kite", agent: "Jett", guns: ["Vandal", "Classic"],
      armor: null, loadout_value: 3800, credits: 0, missing: { armor: "Armor unknown" },
      abilities: [{ id: "cloudburst", charges: 2, missing: {} }],
      ultimate_points: 2, ultimate_points_needed: 8, ultimate_ready: false,
    }] }),
  ]), { selectedRound: 2 });
  const row = within(screen.getByRole("row", { name: /Kite/ }));
  // The main gun as the board shows it: its picture, named for screen readers and on hover, and its price from the game's
  // table. The sidearm sits under it; with no picture installed, it is named.
  const vandal = row.getByRole("img", { name: "Vandal" });
  expect(vandal).toHaveAttribute("src", "/guns/vandal.png");
  expect(vandal.closest(".economy-gun")).toHaveAttribute("title", "Vandal, 2,900 credits");
  expect(vandal.closest(".economy-gun")).toHaveTextContent(/^2,900$/);
  const classic = row.getByText("Classic");
  expect(classic.closest(".economy-sidearms")).not.toBeNull();
  expect(classic.closest(".economy-gun")).toHaveTextContent("ClassicFree");
  expect(classic.closest(".economy-gun")).toHaveAttribute("title", "Classic, free");
  expect(row.getByRole("img", { name: "Cloudburst: 2" })).toBeVisible();
  // The value, with what the player had left under it: a recorded 0 is a 0.
  expect(row.getByText("3,800")).toBeVisible();
  expect(row.getByText("0 left")).toHaveAttribute("title", "Credits left after the buy phase");
  expect(row.getByTitle("Armor unknown")).toHaveTextContent("unknown");
  choose(1);
  expect(screen.queryByText("Kite")).not.toBeInTheDocument();
});

it("asks the coach to choose a round only when no round is chosen", () => {
  open(economy(buys));
  expect(screen.getByText("Choose a round to see each team’s loadout.")).toBeVisible();
  expect(screen.queryByRole("region", { name: /bought/ })).not.toBeInTheDocument();
});

it("says nothing was recorded when the chosen round has no entries", () => {
  open(economy([buy(1, "a", 3900, "pistol"), buy(1, "b", 4000, "pistol"), buy(3, "a", 12000, "half buy")]), { selectedRound: 2, roundNumbers: [1, 2, 3] });
  expect(screen.getByText("Nothing was recorded for round 2.")).toBeVisible();
  expect(screen.queryByText(/Choose a round to see/)).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: /bought/ })).not.toBeInTheDocument();
  expect(within(chart()).getByRole("button", { name: "Round 2. Not recorded." })).toHaveAttribute("aria-pressed", "true");
});

it("says nothing was recorded for a chosen round that is past the last one", () => {
  open(economy(buys), { selectedRound: 9 });
  expect(screen.getByText("Nothing was recorded for round 9.")).toBeVisible();
});

it("gives the coach's team and the opponent their own colours, in the names and the cells", () => {
  open(economy(buys), { coach: south, opponent: north });
  const labels = document.querySelector(".economy-labels")!;
  expect(within(labels as HTMLElement).getByText("South").closest("[data-team]")).toHaveAttribute("data-team", "coach");
  expect(within(labels as HTMLElement).getByText("North").closest("[data-team]")).toHaveAttribute("data-team", "opponent");
  // The coach's team comes first in every round.
  expect(cells(2).map((cell) => cell.dataset.team)).toEqual(["coach", "opponent"]);
  expect(cellText(2)).toEqual(["Eco9,000", "Full21,000"]);
});

describe("following the round bar", () => {
  // jsdom does no layout. Each column is 20px wide in a 100px window onto a chart that is scrolled by `scrollLeft`.
  const many = Array.from({ length: 12 }, (_, index) => index + 1);
  const rows = many.flatMap((number) => [buy(number, "a", 20000, "full buy"), buy(number, "b", 19000, "full buy")]);
  let scrollIntoView: ReturnType<typeof vi.fn>;
  let pageScroll: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    scrollIntoView = vi.fn();
    pageScroll = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView as unknown as typeof Element.prototype.scrollIntoView;
    vi.stubGlobal("scrollTo", pageScroll);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("economy-scroll")) return { left: 0, right: 100 } as DOMRect;
      const number = Number(this.dataset.round);
      const left = (number - 1) * 20 - (this.closest(".economy-scroll") as HTMLElement).scrollLeft;
      return { left, right: left + 20 } as DOMRect;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    // @ts-expect-error The test added it.
    delete Element.prototype.scrollIntoView;
  });

  const scroller = () => document.querySelector<HTMLElement>(".economy-scroll")!;

  it("scrolls the chart sideways to a chosen round that is out of view, and nothing else", () => {
    const { choose } = open(economy(rows), { roundNumbers: many, selectedRound: 1 });
    expect(scroller().scrollLeft).toBe(0);
    choose(10);
    // Round 10 spans 180 to 200 of 240, so the window moves just far enough to show its right edge.
    expect(scroller().scrollLeft).toBe(100);
    choose(1);
    expect(scroller().scrollLeft).toBe(0);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(pageScroll).not.toHaveBeenCalled();
  });

  it("leaves the chart where it is while the chosen round is fully in view, and on a click inside the chart", async () => {
    const { choose, user } = open(economy(rows), { roundNumbers: many, selectedRound: 1 });
    choose(4);
    expect(scroller().scrollLeft).toBe(0);
    scroller().scrollLeft = 60;
    choose(5);
    expect(scroller().scrollLeft).toBe(60);
    await user.click(round(6));
    expect(scroller().scrollLeft).toBe(60);
  });

  it("does not move the chart when the chosen round does not change", () => {
    const { choose } = open(economy(rows), { roundNumbers: many, selectedRound: 2 });
    scroller().scrollLeft = 140;
    choose(2);
    expect(scroller().scrollLeft).toBe(140);
  });
});

it("never says who won a round: every round number is plain grey and no column names a winner (D-032)", () => {
  open(economy(buys), { selectedRound: 2, winners: { 1: "a", 2: "b" } });
  const numbers = [...document.querySelectorAll(".economy-round-number")];
  expect(numbers.map((number) => number.textContent)).toEqual(["1", "2", "3", "4"]);
  expect(numbers.every((number) => !number.hasAttribute("data-winner"))).toBe(true);
  for (const number of [1, 2, 3, 4]) expect(round(number)).not.toHaveAccessibleName(/won|winner/i);
  expect(screen.queryByText(/won|winner|win rate/i)).not.toBeInTheDocument();
});

it("fills the chosen round, never edges it on one side, and never colours a round number by its winner", () => {
  const css = readFileSync(resolve(process.cwd(), "src/review/stats/economy.css"), "utf8");
  expect(css).not.toMatch(/data-winner/);
  expect(css).toMatch(/\.economy-round\[aria-pressed="true"\] \{[^}]*background: var\(--color-selected\)/);
  expect(css).not.toMatch(/\.economy-round\[aria-pressed="true"\][^{]*\{[^}]*border-(left|right|top|bottom)/);
});

it("shows why a game without round records has no chart", () => {
  open(economy(null));
  expect(screen.getByText("No round records were available for this game.")).toBeVisible();
  expect(screen.queryByRole("group", { name: "Every round's buys: choose a round" })).not.toBeInTheDocument();
});

it("runs the round axis from 1 to the highest round named anywhere", () => {
  expect(roundAxis([2, 5], [1, 2, 3])).toEqual([1, 2, 3, 4, 5]);
  expect(roundAxis([], [])).toEqual([]);
});

it("names each team with its logo when it has one, as the prototype's Economy blocks do", () => {
  open(economy(buys), { coach: { ...north, name: "Cloud9" }, selectedRound: 2 });
  const coach = screen.getByRole("heading", { level: 4, name: /Cloud9 bought/ });
  expect(coach.querySelector("img.team-logo")).toHaveAttribute("src", "/logos/cloud9.png");
  expect(screen.getByRole("heading", { level: 4, name: /South bought/ }).querySelector(".review-monogram"))
    .toHaveTextContent("S");
});
