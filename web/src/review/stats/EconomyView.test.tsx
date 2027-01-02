import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { EconomyView } from "./EconomyView";
import { chartTop, roundAxis, runs } from "./economy";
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

const chart = () => screen.getByRole("group", { name: "Choose a round on the chart" });
const round = (number: number) => within(chart()).getByLabelText(new RegExp(`^Round ${number}\\.`));

it("says what the numbers were counted over to a screen reader and on the key's hover, without a caption", () => {
  open(economy(buys));
  const counted = screen.getByText(/^Counted over: each team's total at the end of the buy phase/);
  expect(counted).toHaveClass("sr-only");
  expect(screen.getByRole("list", { name: "Team colours" }))
    .toHaveAttribute("title", "Counted over: each team's total at the end of the buy phase, one entry per team per round.");
  // No intro line explains the view.
  expect(screen.queryByText("What each team took into every round.")).not.toBeInTheDocument();
});

const levelRule = { pistol_rounds: [1, 13], full_buy_from: 20000, half_buy_from: 12000, summary: "Invented rule summary." };
const levelNames = () => within(document.querySelector<HTMLElement>(".economy-axis")!).getAllByRole("button");
const levelsCard = () => screen.getByRole("region", { hidden: true, name: "Buy levels" });

it("names the buy levels and the rule in plain words on the Buy levels card", async () => {
  const { user } = open(economy(buys, { rule: levelRule }));
  const [full] = levelNames();
  expect(full).toHaveAttribute("aria-expanded", "false");
  await user.click(full);
  expect(full).toHaveAttribute("aria-expanded", "true");
  const card = levelsCard();
  expect(card).toHaveAttribute("data-open");
  // The bounds the service's rule draws, in the board's words: whole credits, so a half buy ends one below a full buy.
  expect(card).toHaveTextContent("Full buy20,000 or moreRifles or an Operator, heavy armor, full abilities.");
  expect(card).toHaveTextContent("Half buy12,000 to 19,999SMGs, shotguns or a Marshal, light armor.");
  expect(card).toHaveTextContent("EcoUnder 12,000Pistols, little or no armor. Saving credits.");
  expect(card).toHaveTextContent("Pistol rounds (1 and 13) are their own level, whatever the value.");
  expect(card).toHaveTextContent("at barrier drop, saved and gifted gear included");
  await user.keyboard("{Escape}");
  expect(full).toHaveAttribute("aria-expanded", "false");
  // The level names are the only way in: the heading has no info button of its own.
  expect(screen.queryByRole("button", { name: "Buy levels" })).not.toBeInTheDocument();
});

it("opens from the keyboard and Escape closes it again while the name keeps focus", async () => {
  const { user } = open(economy(buys, { rule: levelRule }));
  const [full] = levelNames();
  await user.tab();
  expect(full).toHaveFocus();
  // The card is shown only by its open state, which is the one source, however the name was reached.
  expect(levelsCard()).toHaveAttribute("data-open");
  await user.keyboard("{Escape}");
  expect(full).toHaveFocus();
  expect(full).toHaveAttribute("aria-expanded", "false");
  expect(levelsCard()).not.toHaveAttribute("data-open");
  await user.keyboard("{Enter}");
  expect(levelsCard()).toHaveAttribute("data-open");
});

it("shows the card only by its open state, so Escape closes it even under the pointer", () => {
  const statsCss = readFileSync(resolve(process.cwd(), "src/review/stats/stats.css"), "utf8");
  const revealing = statsCss.split("}").filter((rule) => /\.buy-levels-card[^{]*\{[^}]*visibility:\s*visible/.test(`${rule}}`))
    .map((rule) => rule.split("{")[0].trim());
  expect(revealing).toEqual([".buy-levels-card[data-open]"]);
});

it("opens while the mouse is over a name, and Escape closes it there until the mouse leaves", async () => {
  const { user } = open(economy(buys, { rule: levelRule }));
  const [full] = levelNames();
  const card = levelsCard();
  await user.hover(full);
  expect(full).toHaveAttribute("aria-expanded", "true");
  expect(card).toHaveAttribute("data-open");
  await user.unhover(full);
  expect(card).not.toHaveAttribute("data-open");
  // Escape closes a card the mouse opened while the focus is elsewhere, and it stays closed under the mouse.
  await user.hover(full);
  await user.keyboard("{Escape}");
  expect(card).not.toHaveAttribute("data-open");
  await user.unhover(full);

  // Clicked open, then Escape with the pointer still on the name: the name and the card both say closed.
  await user.hover(full);
  await user.click(full);
  expect(full).toHaveAttribute("aria-expanded", "true");
  await user.keyboard("{Escape}");
  expect(full).toHaveAttribute("aria-expanded", "false");
  expect(card).not.toHaveAttribute("data-open");
  // A click opens it again, and moving away from a card opened by a click leaves it open.
  await user.click(full);
  expect(card).toHaveAttribute("data-open");
  await user.unhover(full);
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

it("keeps an empty column for a round with no entries and never joins the line across it", () => {
  open(economy([
    buy(1, "a", 20000, "full buy"), buy(1, "b", 19000, "full buy"),
    buy(2, "a", 20000, "full buy"), buy(2, "b", 19000, "full buy"),
    buy(4, "a", 20000, "full buy"), buy(4, "b", 19000, "full buy"),
    buy(5, "a", 20000, "full buy"), buy(5, "b", 19000, "full buy"),
  ]), { roundNumbers: [1, 2, 3, 4, 5] });
  expect(within(chart()).getAllByRole("button")).toHaveLength(5);
  const gap = round(3);
  expect(gap).toHaveAccessibleName("Round 3. Not recorded.");
  // A hatched column, so the lines visibly stop: never a point at 0.
  expect(gap).toHaveAttribute("data-gap");
  expect(gap.querySelector(".economy-point")).toBeNull();
  // Two lines per team: rounds 1 to 2 and rounds 4 to 5.
  expect(document.querySelectorAll('.economy-line[data-team="coach"]')).toHaveLength(2);
  expect(document.querySelectorAll('.economy-line[data-team="opponent"]')).toHaveLength(2);
  // Round 4 is the fourth column of five, so its point sits 70% along, not 50%.
  const points = [...document.querySelectorAll('.economy-line[data-team="coach"]')].map((line) => line.getAttribute("points"));
  expect(points).toEqual([expect.stringMatching(/^10,/), expect.stringMatching(/^70,/)]);
});

it("marks a round whose entries have no value for either team as not recorded, like a round with no entries", () => {
  open(economy([
    buy(1, "a", 20000, "full buy"), buy(1, "b", 19000, "full buy"),
    buy(2, "a", null, null), buy(2, "b", null, null),
    buy(3, "a", 20000, "full buy"), buy(3, "b", 19000, "full buy"),
  ]), { roundNumbers: [1, 2, 3], selectedRound: 2 });
  const empty = round(2);
  expect(empty).toHaveAttribute("data-gap");
  expect(empty).toHaveAccessibleName("Round 2. North: not recorded. South: not recorded.");
  expect(empty.querySelector(".economy-point")).toBeNull();
  // The column can still be chosen, and its block says what is known: both values are not recorded.
  expect(empty).toHaveAttribute("aria-pressed", "true");
  expect(screen.getAllByText("Value not recorded")).toHaveLength(2);
  // Both values missing: the whole round is hatched, so no per-team marker is added on top.
  expect(empty.querySelector(".economy-missing")).toBeNull();
  // One team's value is missing: no hatching, only the point of the team that has one.
  cleanup();
  open(economy([buy(1, "a", 20000, "full buy"), buy(1, "b", null, null)]), { roundNumbers: [1] });
  expect(round(1)).not.toHaveAttribute("data-gap");
});

it("marks the team whose value is missing at the foot of that round's column, in its own colour and shape", () => {
  open(economy([
    buy(1, "a", 20000, "full buy"), buy(1, "b", null, null),
    // South has no entry at all in round 2, which is also a value that is not recorded.
    buy(2, "a", 12000, "half buy"),
    buy(3, "a", null, "pistol"), buy(3, "b", 4000, "pistol"),
    buy(4, "a", 20000, "full buy"), buy(4, "b", 19000, "full buy"),
  ]), { roundNumbers: [1, 2, 3, 4] });
  const marks = (number: number) => [...round(number).querySelectorAll(".economy-missing")].map((mark) => mark.getAttribute("data-team"));
  expect(marks(1)).toEqual(["opponent"]);
  expect(marks(2)).toEqual(["opponent"]);
  expect(marks(3)).toEqual(["coach"]);
  // A team that has a value gets no marker. A mark never takes a height, so it cannot be read as a value.
  expect(marks(4)).toEqual([]);
  expect(round(1).querySelector(".economy-missing")).not.toHaveAttribute("style");
  // The column's name says the same in words.
  expect(round(1)).toHaveAccessibleName("Round 1. North: 20,000, full buy. South: not recorded.");
  expect(round(2)).toHaveAccessibleName("Round 2. North: 12,000, half buy. South: not recorded.");
  expect(round(3)).toHaveAccessibleName("Round 3. North: pistol round, value not recorded. South: 4,000, pistol round.");
  // The key explains the mark in two words, with the rest on hover.
  const note = within(screen.getByRole("list", { name: "Team colours" })).getByText("Not recorded");
  expect(note).toHaveAttribute("title", "A team's value was not recorded in that round.");
});

it("hatches a pistol round with no value and names it in words, never as a value", () => {
  open(economy([buy(1, "a", null, "pistol"), buy(1, "b", null, "pistol")]), { roundNumbers: [1] });
  expect(round(1)).toHaveAttribute("data-gap");
  expect(round(1)).toHaveAccessibleName("Round 1. North: pistol round, value not recorded. South: pistol round, value not recorded.");
  expect(document.querySelector(".economy-point")).toBeNull();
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

it("shows a missing value as not recorded and breaks the line instead of dropping to zero", () => {
  open(economy([
    ...buys,
    buy(5, "a", 20000, "full buy"), buy(5, "b", 19000, "full buy"),
    buy(6, "a", 20000, "full buy"), buy(6, "b", 19000, "full buy"),
  ]), { roundNumbers: [1, 2, 3, 4, 5, 6] });
  expect(round(3)).toHaveAccessibleName("Round 3. North: 12,000, half buy. South: not recorded.");
  expect([...round(3).querySelectorAll(".economy-missing")].map((mark) => mark.getAttribute("data-team"))).toEqual(["opponent"]);
  expect(document.querySelectorAll('.economy-line[data-team="opponent"]')).toHaveLength(2);
  expect(document.querySelector('.economy-line[data-team="coach"]')).toBeInTheDocument();
});

it("draws each team's line at its values' heights on a chart that runs from 0 to 28,000", () => {
  open(economy([
    buy(1, "a", 7000, "eco"), buy(1, "b", 14000, "half buy"),
    buy(2, "a", 21000, "full buy"), buy(2, "b", 28000, "full buy"),
  ]), { roundNumbers: [1, 2] });
  const line = (team: string) => document.querySelector(`.economy-line[data-team="${team}"]`)!.getAttribute("points");
  expect(line("coach")).toBe("25,75 75,25");
  expect(line("opponent")).toBe("25,50 75,0");
});

it("shows both teams where they spent the same, so neither line hides the other", () => {
  open(economy([
    buy(1, "a", 3900, "pistol"), buy(1, "b", 3900, "pistol"), buy(2, "a", 12000, "half buy"), buy(2, "b", 21000, "full buy"),
    buy(3, "a", 21000, "full buy"), buy(3, "b", 21000, "full buy"), buy(4, "a", 21000, "full buy"), buy(4, "b", 21100, "full buy"),
  ]), { roundNumbers: [1, 2, 3, 4] });
  // Rounds 3 and 4 run together, so the first team's dashes lie over the other's line there. Round 1 is a point only.
  const shared = [...document.querySelectorAll(".economy-line-shared")];
  expect(shared.map((line) => [line.getAttribute("data-team"), line.getAttribute("points")])).toEqual([["coach", "62.5,25 87.5,25"]]);
  expect([...document.querySelectorAll<HTMLElement>(".economy-point[data-shared]")]
    .map((point) => [point.closest<HTMLElement>(".economy-round")!.dataset.round, point.dataset.team]))
    .toEqual([["1", "opponent"], ["3", "opponent"], ["4", "opponent"]]);
});

it("draws a point on each recorded value, as on the board, and names a pistol round in words", () => {
  open(economy([buy(1, "a", null, "pistol"), buy(1, "b", 4000, "pistol"), buy(2, "a", 4000, "eco"), buy(2, "b", 9000, "eco")]),
    { roundNumbers: [1, 2] });
  // Three recorded values, three points: North's missing value in round 1 is the dashed outline, never a point at 0.
  const points = [...document.querySelectorAll<HTMLElement>(".economy-point")];
  expect(points.map((point) => [point.closest<HTMLElement>(".economy-round")!.dataset.round, point.dataset.team]))
    .toEqual([["1", "opponent"], ["2", "coach"], ["2", "opponent"]]);
  expect(round(1).querySelector('.economy-missing[data-team="coach"]')).not.toBeNull();
  expect(document.querySelectorAll(".economy-line")).toHaveLength(2);
  // North's lone value in round 2 is a short level stroke across its column, so its line still shows.
  const [x1, x2] = document.querySelector('.economy-line[data-team="coach"]')!.getAttribute("points")!.split(" ")
    .map((point) => Number(point.split(",")[0]));
  expect(x1).toBeCloseTo(75 - 100 / 6);
  expect(x2).toBeCloseTo(75 + 100 / 6);
  // A pistol round with a value is told apart by its name, not by a mark that reads like a value.
  expect(round(1)).toHaveAccessibleName("Round 1. North: pistol round, value not recorded. South: 4,000, pistol round.");
  expect(chart()).not.toHaveTextContent("Pistol");
});

it("draws the half-time line before the second pistol round, and not when that round is not on the chart", () => {
  const second = [buy(12, "a", 21000, "full buy"), buy(13, "a", 3900, "pistol")];
  open(economy(second), { roundNumbers: [12, 13] });
  const halfTime = document.querySelectorAll(".economy-half");
  expect(halfTime).toHaveLength(1);
  // Thirteen columns, the line between the twelfth and the thirteenth.
  expect(Number(halfTime[0].getAttribute("x1"))).toBeCloseTo((12 / 13) * 100);
  cleanup();
  open(economy(buys));
  expect(document.querySelector(".economy-half")).toBeNull();
});

it("draws a line before overtime too, as the teams swap sides there, and never calls overtime the second half", () => {
  open(economy([
    buy(24, "a", 21000, "full buy", { side: "defense" }), buy(24, "b", 19000, "full buy", { side: "attack" }),
    buy(25, "a", 21000, "full buy"), buy(25, "b", 19000, "full buy"),
    buy(26, "a", 21000, null, { side: "defense" }), buy(26, "b", 19000, "full buy", { side: "attack" }),
  ]), { roundNumbers: [24, 25, 26] });
  // 26 columns: one line before round 13, one before round 25.
  expect([...document.querySelectorAll(".economy-half")].map((line) => Number(line.getAttribute("x1"))))
    .toEqual([(12 / 26) * 100, (24 / 26) * 100]);
  // A round whose kind can't be named says so in words.
  expect(round(26)).toHaveAccessibleName("Round 26. North: 21,000, not named. South: 19,000, full buy.");
  expect(chart()).not.toHaveTextContent(/half/i);
});

it("names the three levels on the axis without a scale, each opening the Buy levels card with its level standing out", async () => {
  const user = userEvent.setup();
  open(economy(buys, {
    rule: { pistol_rounds: [1, 13], full_buy_from: 20000, half_buy_from: 12000, summary: "Invented." },
  }));
  const axis = document.querySelector<HTMLElement>(".economy-axis")!;
  const names = within(axis).getAllByRole("button");
  // Short names beside the chart, the full ones for screen readers and on the card.
  expect(names.map((name) => name.textContent)).toEqual(["Full", "Half", "Eco"]);
  expect(names.map((name) => name.getAttribute("aria-label"))).toEqual([
    "Full buy: what it means", "Half buy: what it means", "Eco: what it means",
  ]);
  const card = within(axis).getByRole("region", { hidden: true, name: "Buy levels" });
  expect(card).not.toHaveAttribute("data-open");
  await user.hover(names[1]);
  expect(names[1]).toHaveAttribute("aria-expanded", "true");
  expect(card).toHaveAttribute("data-open");
  expect(card).toHaveAttribute("data-level", "half");
  expect(card).toHaveTextContent("Half buy12,000 to 19,999");
  await user.hover(names[2]);
  expect(card).toHaveAttribute("data-level", "eco");
  await user.unhover(names[2]);
  expect(card).not.toHaveAttribute("data-open");
  // A click keeps it open after the pointer leaves, and Escape closes it.
  await user.click(names[0]);
  await user.unhover(names[0]);
  expect(card).toHaveAttribute("data-level", "full");
  await user.keyboard("{Escape}");
  expect(card).not.toHaveAttribute("data-open");
  expect(names[0]).toHaveAttribute("aria-expanded", "false");
  // Each level has its own shading.
  expect([...document.querySelectorAll(".economy-band")].map((band) => band.getAttribute("data-band"))).toEqual(["full", "half", "eco"]);
});

it("fits every round in the chart's width, so nothing in the view scrolls sideways", () => {
  const many = Array.from({ length: 30 }, (_, index) => index + 1);
  open(economy(many.flatMap((number) => [buy(number, "a", 20000, "full buy"), buy(number, "b", 19000, "full buy")])),
    { roundNumbers: many });
  expect(within(chart()).getAllByRole("button")).toHaveLength(30);
  expect(document.querySelector(".economy-scroll, [data-scrolls-sideways]")).toBeNull();
  // Every column shares the width: none keeps a width of its own that could push past the panel.
  const css = readFileSync(resolve(process.cwd(), "src/review/stats/economy.css"), "utf8");
  expect(css).toMatch(/\.economy-round \{[^}]*flex: 1 1 0;[^}]*min-width: 0;/);
});

it("writes only some round numbers under the chart, always the chosen one and the last, so none overlap", () => {
  const many = Array.from({ length: 22 }, (_, index) => index + 1);
  open(economy(many.flatMap((number) => [buy(number, "a", 20000, "full buy"), buy(number, "b", 19000, "full buy")])),
    { roundNumbers: many, selectedRound: 7 });
  const written = [...document.querySelectorAll<HTMLElement>(".economy-round-number:not([data-hidden])")].map((number) => number.textContent);
  expect(written).toEqual(["1", "5", "7", "9", "13", "17", "22"]);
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
  expect(within(northBlock).getByText("Player loadouts not recorded. 3,200 credits left.")).toBeVisible();
  // The old block of facts under the heading is gone.
  expect(northBlock.querySelector("dl")).toBeNull();

  const southBlock = screen.getByRole("region", { name: "South bought, round 3" });
  expect(within(southBlock).getByText("Kind not named")).toBeVisible();
  // Missing, in a few words, with the reason on hover.
  expect(within(southBlock).getByText("Value not recorded")).toHaveAttribute("title", "No loadout value was recorded for this round.");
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
    .toEqual(["Player", "Guns", "Armor", "Abilities", "Ultimate", "Value"]);
  expect(table.querySelector("thead")).toHaveClass("sr-only");
  expect(within(table).getAllByRole("row")).toHaveLength(4);
  const kite = within(within(table).getByRole("row", { name: /Kite/ }));
  // Without the heading row, each mark says what it is on hover and to a screen reader: heavy armor is a filled shield.
  const armor = kite.getByTitle("heavy armor (50)");
  expect(armor).toHaveTextContent("Armor 50");
  expect(armor.querySelector("path[data-fill]")).not.toBeNull();
  expect(kite.getByText("3,800")).toHaveAttribute("title", expect.stringMatching(/^Value: .*barrier drop.*900 credits left/));
  // The face says the agent, so the name is on hover.
  expect(kite.getByRole("rowheader")).toHaveAttribute("title", "Kite, Jett");
  const bang = within(within(table).getByRole("row", { name: /Bang/ }));
  // Bang's gun and armor are unknown, each with its reason; the abilities were recorded and there were none.
  expect(bang.getByTitle("No gun list.")).toHaveTextContent("unknown");
  expect(bang.getByTitle("No armor points.")).toHaveTextContent("-Armor unknown");
  expect(bang.getByText("none")).toBeVisible();
  expect(bang.getByLabelText("Not recorded")).toHaveTextContent("-");
  expect(bang.queryByText("0")).not.toBeInTheDocument();
  const wren = within(within(table).getByRole("row", { name: /Wren/ }));
  // A player always holds a gun, so a gun is never none: Wren's is unknown, with the reason. The armor and abilities
  // were recorded as none, not as 0.
  expect(wren.getByTitle("Listed without a gun.")).toHaveTextContent("unknown");
  expect(wren.getByText("none")).toBeVisible();
  expect(wren.getByTitle("no armor")).toHaveAttribute("data-none");
  expect(wren.getByTitle("no armor")).toHaveTextContent("No armor");
  expect(kite.getByTitle("No ability report for this player.")).toHaveTextContent("not recorded");
  // The ultimate in a few characters: the points out of those it needs, a boxed "Ult" when ready, or a dash with the
  // reason, never a 0. The words are on hover and for screen readers.
  expect(kite.getByTitle("Ultimate: 5 of 7 points")).toHaveTextContent(/^5\/7Ultimate: 5 of 7 points$/);
  expect(bang.getByTitle("Ultimate ready at barrier drop")).toHaveAttribute("data-ready");
  expect(bang.getByTitle("Ultimate ready at barrier drop")).toHaveTextContent(/^Ult/);
  expect(wren.getByTitle("Invented: no ultimate points.")).toHaveTextContent(/^-/);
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
  expect(kite.getByTitle("3 ultimate points. Invented: never ready this game.")).toHaveTextContent(/^3/);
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
  // A gun with no picture is named; the sidearm is on hover.
  expect(moth.getByTitle("Invented Blaster. Constructor")).toHaveTextContent(/^Invented Blaster/);
  expect(table).not.toHaveTextContent("NaN");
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
  // The main gun's picture. Its name, price and the sidearm are on hover and for screen readers, from the game's table.
  const gun = row.getByTitle("Vandal, 2,900 credits. Classic, free");
  expect(gun.querySelector("img")).toHaveAttribute("src", "/guns/vandal.png");
  expect(gun).toHaveTextContent("Vandal, 2,900 credits. Classic, free");
  expect(gun.querySelector(".sr-only")).toHaveTextContent("Vandal, 2,900 credits. Classic, free");
  expect(row.getByRole("img", { name: "Cloudburst: 2" })).toBeVisible();
  // The value, with what the player had left on hover: a recorded 0 is a 0.
  const value = row.getByText("3,800");
  expect(value).toHaveAttribute("title", expect.stringMatching(/ 0 credits left after the buy phase\.$/));
  // A phone or tablet has no hover, so a tap shows the credits left, and a tap elsewhere closes them.
  fireEvent.pointerEnter(value, { pointerType: "touch" });
  fireEvent.click(value);
  expect(document.querySelector(".round-buy-tip")).toHaveTextContent(/ 0 credits left after the buy phase\.$/);
  fireEvent.pointerDown(document.body);
  expect(document.querySelector(".round-buy-tip")).toBeNull();
  expect(row.getByTitle("Armor unknown")).toHaveTextContent("Armor unknown");
  choose(1);
  expect(screen.queryByText("Kite")).not.toBeInTheDocument();
});

it("asks the coach to choose a round only when no round is chosen", () => {
  open(economy(buys));
  expect(screen.getByText("Choose a round on the chart.")).toBeVisible();
  expect(screen.queryByRole("region", { name: /bought/ })).not.toBeInTheDocument();
});

it("says nothing was recorded when the chosen round has no entries", () => {
  open(economy([buy(1, "a", 3900, "pistol"), buy(1, "b", 4000, "pistol"), buy(3, "a", 12000, "half buy")]), { selectedRound: 2, roundNumbers: [1, 2, 3] });
  expect(screen.getByRole("heading", { level: 4, name: "Round 2" })).toBeVisible();
  expect(screen.getByText("Not recorded.")).toBeVisible();
  expect(screen.queryByText(/Choose a round on the chart/)).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: /bought/ })).not.toBeInTheDocument();
  expect(within(chart()).getByRole("button", { name: "Round 2. Not recorded." })).toHaveAttribute("aria-pressed", "true");
});

it("says nothing was recorded for a chosen round that is past the last one", () => {
  open(economy(buys), { selectedRound: 9 });
  expect(screen.getByRole("heading", { level: 4, name: "Round 9" })).toBeVisible();
  expect(screen.getByText("Not recorded.")).toBeVisible();
});

it("gives the coach's team and the opponent their own colours, and shows each one's line in the key", () => {
  open(economy(buys), { coach: south, opponent: north });
  const key = screen.getByRole("list", { name: "Team colours" });
  const southItem = within(key).getByText("South").closest("li")!;
  const northItem = within(key).getByText("North").closest("li")!;
  expect(southItem).toHaveAttribute("data-team", "coach");
  expect(northItem).toHaveAttribute("data-team", "opponent");
  expect(document.querySelectorAll('.economy-line[data-team="coach"]').length).toBeGreaterThan(0);
});

it("follows the round bar: the chosen round is filled, and nothing moves", () => {
  const { choose } = open(economy(buys), { selectedRound: 1 });
  expect(round(1)).toHaveAttribute("aria-pressed", "true");
  choose(3);
  expect(round(3)).toHaveAttribute("aria-pressed", "true");
  expect(round(1)).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByRole("region", { name: "North bought, round 3" })).toBeVisible();
});

describe("the hover card", () => {
  // jsdom does no layout. The chart is 300px wide and starts at 10px, with 20px columns. The card is 210px wide.
  const many = Array.from({ length: 14 }, (_, index) => index + 1);
  const rows = many.flatMap((number) => [buy(number, "a", 20000, "full buy"), buy(number, "b", 19000, "full buy")]);

  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("economy-chart")) return { left: 10, right: 310, width: 300 } as DOMRect;
      const left = 10 + (Number(this.dataset.round) - 1) * 20;
      return { left, right: left + 20, width: 20 } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("economy-chart") ? 300 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("economy-tip") ? 210 : 0;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const card = () => document.querySelector<HTMLElement>(".economy-tip");

  it("opens beside the round, inside the chart's own box, and closes again", async () => {
    const { user } = open(economy(rows), { roundNumbers: many });
    expect(card()).toBeNull();
    await user.hover(round(5));
    expect(card()).toHaveTextContent("Round 5");
    expect(card()).toHaveTextContent("North");
    expect(card()).toHaveTextContent("20,000, full buy");
    expect(document.querySelector(".economy-chart")).toContainElement(card());
    await user.unhover(round(5));
    expect(card()).toBeNull();
  });

  it("closes on Escape when the mouse opened it and the focus is elsewhere", async () => {
    const { user } = open(economy(rows), { roundNumbers: many });
    await user.hover(round(5));
    expect(card()).toHaveTextContent("Round 5");
    expect(document.activeElement).toBe(document.body);
    await user.keyboard("{Escape}");
    expect(card()).toBeNull();
  });

  it("is centred on its round when there is room, and pulled back inside the chart at either end", async () => {
    const { user } = open(economy(rows), { roundNumbers: many });
    // Round 8's middle is 150px along: 150 - 105 = 45.
    await user.hover(round(8));
    expect(card()!.style.left).toBe("45px");
    // Round 1's middle is 10px along. Centred, the card would start 95px to the left of the chart.
    await user.hover(round(1));
    expect(card()!.style.left).toBe("0px");
    // Round 14's middle is 270px along. The card ends at the chart's right edge, 300px.
    await user.hover(round(14));
    expect(card()!.style.left).toBe("90px");
  });

  it("opens on keyboard focus and closes when focus leaves", async () => {
    const { user } = open(economy(rows), { roundNumbers: many });
    // The three level names beside the chart come first.
    for (const level of ["Full buy", "Half buy", "Eco"]) {
      await user.tab();
      expect(document.activeElement).toHaveAccessibleName(`${level}: what it means`);
    }
    expect(card()).toBeNull();
    await user.tab();
    expect(card()).toHaveTextContent("Round 1");
    await user.tab();
    expect(card()).toHaveTextContent("Round 2");
    await user.tab({ shift: true });
    expect(card()).toHaveTextContent("Round 1");
    // Back to the level names: no round has the focus, so no card.
    await user.tab({ shift: true });
    expect(card()).toBeNull();
  });

  it("says not recorded for a round nobody recorded", async () => {
    const { user } = open(economy([buy(1, "a", 3900, "pistol"), buy(3, "a", 12000, "half buy")]), { roundNumbers: [1, 3] });
    await user.hover(within(chart()).getByRole("img", { name: "Round 2. Not recorded." }));
    expect(card()).toHaveTextContent("Round 2");
    expect(card()).toHaveTextContent("Not recorded");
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
  expect(css).toMatch(/\.economy-round\[aria-pressed="true"\] \.economy-round-plot \{ background:/);
  expect(css).not.toMatch(/aria-pressed="true"\][^{]*\{[^}]*(border-(left|right|top|bottom)|box-shadow)/);
});

it("shows why a game without round records has no chart", () => {
  open(economy(null), { roundNumbers: [] });
  expect(screen.getByText("No round records were available for this game.")).toBeVisible();
  expect(screen.queryByRole("group", { name: "Choose a round on the chart" })).not.toBeInTheDocument();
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
