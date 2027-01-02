import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { getMapByName } from "../../map";
import { mapProjection } from "../../map/projection";
import { GameReview } from "../GameReview";
import { expectRound, openRounds, pickRound, roundButton } from "../roundPlayer.testing";

// Invented, partial practice game: two rounds, two players a side.
const detail: components["schemas"]["GameDetail"] = {
  game: {
    ...inventedGame,
    teams: [
      { id: "a", name: "North", rounds_won: 13, missing: {} },
      { id: "b", name: "South", rounds_won: 4, missing: {} },
    ],
  },
  rounds: [12, 13].map((number) => ({
    number,
    started_at: `2030-01-01T${number}:00:00Z`,
    ended_at: `2030-01-01T${number}:01:30Z`,
    winner_team_id: "a",
    end_reason: null,
    // The service counts the score. These invented rounds pick up a game North leads.
    score_after: [{ team_id: "a", rounds_won: number - 4 }, { team_id: "b", rounds_won: 4 }],
    teams: [],
    missing: {},
  })),
  missing: {},
};

const gameId = inventedGame.id;
const player = (player_id: string, team_id: string, name: string | null, agent: string): components["schemas"]["DuelPlayer"] => (
  { player_id, team_id, name, agent, missing: name ? {} : { name: "No name was recorded." } }
);
const scope = (...round_numbers: number[]) => ({ games: round_numbers.length ? [{ game_id: gameId, round_numbers }] : [] });
const at = (round: number, seconds: number) => new Date(Date.parse(`2030-01-01T${round}:00:00Z`) + seconds * 1000).toISOString();

const duels: components["schemas"]["DuelStats"] = {
  rosters: [
    { game_id: gameId, team_id: "a", players: [player("ana", "a", "Ana", "Jett"), player("ben", "a", "Ben", "Sage")] },
    { game_id: gameId, team_id: "b", players: [player("cy", "b", "Cy", "Omen"), player("dee", "b", null, "Raze")] },
  ],
  pairs: [
    {
      player_ids: ["ana", "cy"], fight_count: 3, wins_by_player: { ana: 2, cy: 1 }, counted_over: scope(12, 13), missing: {},
      fights: [
        { game_id: gameId, round_number: 12, at: at(12, 2), killer_id: "ana", victim_id: "cy" },
        { game_id: gameId, round_number: 13, at: at(13, 30), killer_id: "cy", victim_id: "ana" },
        { game_id: gameId, round_number: 13, at: at(13, 100), killer_id: "ana", victim_id: "cy" },
      ],
    },
    {
      player_ids: ["ana", "dee"], fight_count: null, wins_by_player: null, fights: [], counted_over: scope(12),
      missing: { fight_count: "never_met", wins_by_player: "never_met" },
    },
    {
      player_ids: ["ben", "cy"], fight_count: null, wins_by_player: null, fights: [], counted_over: scope(),
      missing: { fight_count: "no_evidence", wins_by_player: "no_evidence" },
    },
    {
      player_ids: ["ben", "dee"], fight_count: 1, wins_by_player: { ben: 0, dee: 1 }, counted_over: scope(13), missing: {},
      fights: [{ game_id: gameId, round_number: 13, at: at(13, 10), killer_id: "dee", victim_id: "ben" }],
    },
  ],
  counted_over: scope(12, 13),
  excluded_rounds: [{ game_id: gameId, round_number: 14, reason: "no_timeline" },
    { game_id: gameId, round_number: 15, reason: "times_unusable" }],
  excluded_kills: [{ game_id: gameId, round_number: 12, at: at(12, 9), killer_id: "zed", victim_id: "ana", reason: "unknown_team" }],
};

// Invented buys for the two rounds above. The rounds before them were not recorded.
const buy = (round: number, team: string, loadout: number, kind: components["schemas"]["TeamBuy"]["kind"]) => (
  { round_number: round, team_id: team, side: team === "a" ? "attack" : "defense" as const, credits: 3000, loadout_value: loadout, players: null, kind, missing: {} }
);
const economy: components["schemas"]["Economy"] = {
  game_id: gameId,
  counted_over: "each team's total at the end of the buy phase, one entry per team per round",
  rule: { pistol_rounds: [1, 13], full_buy_from: 17500, half_buy_from: 10000, summary: "Invented rule summary." },
  kinds: ["pistol", "full buy", "half buy", "eco"],
  team_ids: ["a", "b"],
  buys: [buy(12, "a", 21000, "full buy"), buy(12, "b", 9000, "eco"), buy(13, "a", 3900, "pistol"), buy(13, "b", 4000, "pistol")],
  missing: {},
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

interface Options {
  detail?: components["schemas"]["GameDetail"];
  stats?: components["schemas"]["DuelStats"];
  statsResponse?: () => Response | Promise<Response>;
  timeline?: components["schemas"]["Timeline"];
  failFirstRound?: boolean;
  savedTeam?: string;
  economyResponse?: () => Response | Promise<Response>;
}

async function openStatsTab({ detail: shown = detail, stats = duels, statsResponse, timeline, failFirstRound, savedTeam, economyResponse }: Options = {}) {
  const user = userEvent.setup();
  const path = `/games/${encodeURIComponent(gameId)}`;
  const fetchApi = vi.fn(async (url: string) => {
    if (url === `/api${path}`) return Response.json(shown);
    if (url === "/api/work/my-team") {
      return savedTeam
        ? Response.json({ team_id: savedTeam })
        : Response.json({ detail: "No saved work here yet." }, { status: 404 });
    }
    if (url === `/api${path}/stats/duels`) return (statsResponse ?? (() => Response.json(stats)))();
    if (url === `/api${path}/stats/economy`) return (economyResponse ?? (() => Response.json(economy)))();
    // Stats shows the map with the coach's drawings, as the Replay does. This game has none saved.
    if (url === `/api/work${path}/drawings`) return Response.json({ detail: "No saved work here yet." }, { status: 404 });
    if (url.startsWith(`/api${path}/rounds/`)) {
      if (failFirstRound) {
        failFirstRound = false;
        return Response.json({ detail: "Could not read the round." }, { status: 503 });
      }
      const round_number = Number(url.split("/").at(-1));
      return Response.json({
        ...(timeline ?? { game_id: gameId, players: [], events: [], missing: {} }),
        round_number,
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  });
  vi.stubGlobal("fetch", fetchApi);
  render(
    <MemoryRouter initialEntries={[`/library${path}`]}>
      <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
    </MemoryRouter>,
  );
  await user.click(await screen.findByRole("tab", { name: "Stats" }));
  const duelsRequests = () => fetchApi.mock.calls.filter(([url]) => url.endsWith("/stats/duels")).length;
  const economyRequests = () => fetchApi.mock.calls.filter(([url]) => url.endsWith("/stats/economy")).length;
  return { user, duelsRequests, economyRequests };
}

const cellTexts = (row: HTMLElement) => within(row).getAllByRole("button").map((cell) => cell.textContent);

it("shows each pair as fights won - lost from the coach's player, with what it was counted over", async () => {
  await openStatsTab();
  const grid = await screen.findByRole("table", { name: /North down the side, South across the top/ });
  // The first row names the two teams. The players of each follow.
  const [, header, ...rows] = within(grid).getAllByRole("row");
  expect(within(header).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Cy, Omen", "Unknown player, Raze"]);
  expect(within(rows[0]).getByRole("rowheader")).toHaveTextContent("Ana, Jett");
  // The face says the agent, so the agent's name is for screen readers and the hover only.
  expect(within(rows[0]).getByText(", Jett")).toHaveClass("sr-only");
  expect(within(rows[0]).getByRole("rowheader")).toHaveAttribute("title", "Ana, Jett");
  expect(cellTexts(rows[0])).toEqual(["2 - 1", "No fights of 1 round"]);
  expect(cellTexts(rows[1])).toEqual(["No data no shared round counted", "0 - 1 of 1 round"]);
  expect(screen.getByText(/North down the side, South across the top/)).toBeVisible();
  // The switch names the view on screen; the heading is for screen readers. The caption says what was counted over.
  expect(screen.getByRole("heading", { level: 3, name: "Duels" })).toHaveClass("sr-only");
  const caption = screen.getByText("Fights won - lost, 2 rounds");
  expect(caption).toBeVisible();
  expect(caption).toHaveClass("duels-sub");
  expect(screen.getByRole("button", { name: /Ana against Cy: 2 won, 1 lost, counted over the 2 rounds they both played/ })).toBeVisible();
  expect(screen.getByText("Round 14 left out: no recording of what happened.")).toBeVisible();
  expect(screen.getByText("1 kill in round 12 left out because a player's team could not be confirmed.")).toBeVisible();
});

it("names each team over its players, and rings every portrait in its team's colour", async () => {
  const { user } = await openStatsTab();
  const grid = await screen.findByRole("table");
  // The coach's team over the names down the side, the opponent over the columns it spans.
  const coach = within(grid).getByRole("columnheader", { name: "North" });
  const opponent = within(grid).getByRole("columnheader", { name: "South" });
  expect(coach).toHaveAttribute("scope", "col");
  expect(coach).toHaveAttribute("data-team", "coach");
  expect(opponent).toHaveAttribute("scope", "colgroup");
  expect(opponent).toHaveAttribute("colspan", "2");
  expect(opponent).toHaveAttribute("data-team", "opponent");
  // Without an installed logo the heading keeps the team's initials, as the top bar does.
  expect(coach.querySelector(".review-monogram")).toHaveTextContent("N");
  expect(opponent.querySelector(".review-monogram")).toHaveTextContent("S");

  const sides = (selector: string, header: HTMLElement) => [...header.querySelectorAll(selector)].map((el) => el.getAttribute("data-ring"));
  for (const cell of within(grid).getAllByRole("rowheader")) expect(sides(".duels-player", cell.parentElement!)).toEqual(["coach"]);
  const [, players] = within(grid).getAllByRole("row");
  expect(sides(".duels-player", players)).toEqual(["opponent", "opponent"]);

  // The open pair's faces are ringed too: the one who killed and the one who died each in their own team's colour.
  await user.click(screen.getByRole("button", { name: /Ana against Cy/ }));
  const open = screen.getByRole("region", { name: /Ana vs Cy/ });
  const faces = within(open).getAllByRole("listitem").map((item) =>
    [...item.querySelectorAll(".duels-face")].map((face) => [face.getAttribute("data-role"), face.getAttribute("data-ring")]));
  expect(faces).toEqual([
    [["killer", "coach"], ["victim", "opponent"]],
    [["killer", "opponent"], ["victim", "coach"]],
    [["killer", "coach"], ["victim", "opponent"]],
  ]);
});

it("keeps the team colours when the saved team is the other one", async () => {
  await openStatsTab({ savedTeam: "b" });
  const grid = await screen.findByRole("table");
  expect(within(grid).getByRole("columnheader", { name: "South" })).toHaveAttribute("data-team", "coach");
  expect(within(grid).getByRole("columnheader", { name: "North" })).toHaveAttribute("data-team", "opponent");
  expect(within(grid).getAllByRole("rowheader")[0].querySelector(".duels-player")).toHaveAttribute("data-ring", "coach");
});

it("highlights just the pair shown on the map and restores the selection after previewing", async () => {
  const { user } = await openStatsTab();
  const grid = await screen.findByRole("table");
  const [selected, preview] = within(grid).getAllByRole("button");
  await user.click(selected);
  await user.hover(preview);
  expect(within(grid).getAllByRole("button").filter(cell => cell.hasAttribute("data-active"))).toEqual([preview]);
  expect(within(grid).getByRole("columnheader", { name: /Unknown player/ })).toHaveAttribute("data-active");
  expect(within(grid).getAllByRole("rowheader")[0]).toHaveAttribute("data-active");
  await user.unhover(preview);
  expect(selected).toHaveAttribute("data-active");
  expect(preview).not.toHaveAttribute("data-active");
});

it("explains rounds left out of Duels because some event times were missing or out of order", async () => {
  await openStatsTab();
  expect(await screen.findByText("Round 15 left out: some event times were missing or out of order.")).toBeVisible();
});

it("names an agent the feed gives only by its ID, and never shows the ID", async () => {
  const omenId = "8e253930-4c05-31dd-1b6c-968525494517";
  const unknownId = "00000000-1111-2222-3333-444444444444";
  await openStatsTab({ stats: { ...duels, rosters: [duels.rosters[0], {
    game_id: gameId, team_id: "b", players: [player("cy", "b", "Cy", omenId), player("dee", "b", null, unknownId)],
  }] } });
  const grid = await screen.findByRole("table", { name: /North down the side, South across the top/ });
  const [, header] = within(grid).getAllByRole("row");
  expect(within(header).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(
    ["Cy, Omen", "Unknown player, Agent unknown"],
  );
  // Not in any text, label or tooltip. A portrait's file is named by the ID, which no one reads.
  const shown = [document.body.textContent, ...[...document.querySelectorAll("[title], [aria-label]")]
    .flatMap((element) => [element.getAttribute("title"), element.getAttribute("aria-label")])].join(" ");
  expect(shown).not.toContain(omenId);
  expect(shown).not.toContain(unknownId);
});

it("names each cell starting with the text shown on it", async () => {
  await openStatsTab();
  await screen.findByRole("table");
  expect(screen.getByRole("button", { name: /^2 - 1, Ana against Cy: 2 won, 1 lost/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /^No fights, of 1 round, Ana against Unknown player/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /^No data, no shared round counted, Ben against Cy/ })).toBeVisible();
});

it("puts the saved team down the side, and flips the rows and the wins", async () => {
  await openStatsTab({ savedTeam: "b" });
  const grid = await screen.findByRole("table", { name: /South down the side, North across the top/ });
  const [teams, header, ...rows] = within(grid).getAllByRole("row");
  expect(within(teams).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["SSouth", "NNorth"]);
  expect(within(header).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Ana, Jett", "Ben, Sage"]);
  expect(within(rows[0]).getByRole("rowheader")).toHaveTextContent("Cy, Omen");
  expect(cellTexts(rows[0])).toEqual(["1 - 2", "No data no shared round counted"]);
  expect(cellTexts(rows[1])).toEqual(["No fights of 1 round", "1 - 0 of 1 round"]);
  // Said once, in the table's name, for screen readers. The team headings over the players show it to everyone else.
  expect(screen.queryByText(/down, .* across/)).not.toBeInTheDocument();
});

it.each([
  [true, "no shared round counted", "None of the rounds counted recorded both Ben and Cy, so there is nothing to count."],
  [false, "no shared round", "No round recorded both Ben and Cy, so there is nothing to count."],
] as const)("scopes a missing pair to the evidence when rounds were left out: %s", async (excluded, scope, explanation) => {
  const { user } = await openStatsTab({ stats: { ...duels, excluded_rounds: excluded ? duels.excluded_rounds : [] } });
  const cell = await screen.findByRole("button", { name: /Ben against Cy/ });
  expect(cell).toHaveAttribute("title", explanation);
  expect(cell.textContent).toBe(`No data ${scope}`);
  expect(cell).toHaveAccessibleName(`No data, ${scope}, Ben against Cy: ${explanation}`);
  await user.click(cell);
  expect(within(screen.getByRole("region", { name: "Ben vs Cy" })).getByText(explanation)).toBeVisible();
});

it("shows missing counts in words, never as zero", async () => {
  const { user } = await openStatsTab();
  await user.click(await screen.findByRole("button", { name: /Ana against Unknown player/ }));
  expect(screen.getByText("Ana vs Unknown player: no fights")).toBeVisible();
  expect(screen.getByText("No fight between Ana and Unknown player was recorded in the 1 round they both played.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: /Ben against Cy/ }));
  expect(screen.getByText("Ben vs Cy: no data")).toBeVisible();
  expect(screen.getByText("None of the rounds counted recorded both Ben and Cy, so there is nothing to count.")).toBeVisible();
  expect(screen.queryByRole("region", { name: /Ben vs Cy/ })?.querySelector("li")).toBeNull();
});

it("shows a player missing from the win counts as no data, not as zero", async () => {
  await openStatsTab({
    stats: {
      ...duels,
      pairs: duels.pairs.map((pair) => pair.player_ids[0] === "ana" && pair.player_ids[1] === "cy"
        ? { ...pair, wins_by_player: { ana: 2 } }
        : pair),
    },
  });
  const grid = await screen.findByRole("table");
  expect(cellTexts(within(grid).getAllByRole("row")[2])).toEqual(["No data", "No fights of 1 round"]);
});

it("shows a pair's own counted-over under its count only when it differs from the game's", async () => {
  await openStatsTab();
  const grid = await screen.findByRole("table");
  const scopeLines = within(grid).getAllByRole("button").map((cell) => cell.querySelector(".duels-of")?.textContent ?? null);
  // Ana and Cy were counted over both rounds, like the game: nothing repeated. The other pairs say how many.
  expect(scopeLines).toEqual([null, "of 1 round", "no shared round counted", "of 1 round"]);
  expect(screen.getByText("Fights won - lost, 2 rounds")).toBeVisible();
  expect(screen.getByRole("button", { name: /^0 - 1, of 1 round, Ben against Unknown player: 0 won, 1 lost, counted over the 1 round they both played/ })).toBeVisible();
});

it("lists the fights of a clicked cell, announces them and closes them on a second click", async () => {
  const { user } = await openStatsTab();
  const cell = await screen.findByRole("button", { name: /Ana against Cy/ });
  expect(cell).toHaveAttribute("aria-expanded", "false");
  await user.click(cell);
  expect(cell).toHaveAttribute("aria-expanded", "true");
  const open = screen.getByRole("region", { name: /Ana vs Cy/ });
  expect(cell).toHaveAttribute("aria-controls", open.id);
  expect(screen.getByText("Ana vs Cy: 3 fights listed below the grid.")).toHaveAttribute("role", "status");
  expect(within(open).getByRole("heading")).toHaveTextContent("Ana vs Cy - 3 fights");
  // As on the board: "R12" on screen ("Round 12" for screen readers), the time, the faces, the words and a play button
  // whose name says the round and the time it opens.
  const items = within(open).getAllByRole("listitem").map((item) => [
    item.querySelector(".duels-round")!.textContent, item.querySelector(".duels-time")!.textContent,
    item.querySelector(".duels-kill")!.textContent, within(item).getByRole("button").getAttribute("aria-label"),
    item.getAttribute("data-killer"),
  ]);
  expect(items).toEqual([
    ["R12Round 12", "0:02", "Ana killed Cy", "Watch round 12, 0:02", "coach"],
    ["R13Round 13", "0:30", "Cy killed Ana", "Watch round 13, 0:30", "opponent"],
    ["R13Round 13", "1:40", "Ana killed Cy", "Watch round 13, 1:40", "coach"],
  ]);
  expect(within(open).getAllByText(/^R1[23]$/)[0]).toHaveAttribute("aria-hidden", "true");
  // The won - lost is on the cell; the open pair repeats it for screen readers with what it was counted over.
  expect(within(open).getByText("2 won, 1 lost, counted over the 2 rounds they both played.")).toHaveClass("sr-only");
  await user.click(cell);
  expect(screen.queryByRole("region", { name: /Ana vs Cy/ })).not.toBeInTheDocument();
  expect(screen.queryByText(/fights listed below the grid/)).not.toBeInTheDocument();
});

it("opens the Replay 3 seconds before the kill, never before the start or after the end of the round", async () => {
  const { user } = await openStatsTab();
  await user.click(await screen.findByRole("button", { name: /Ana against Cy/ }));
  await user.click(screen.getByRole("button", { name: "Watch round 13, 0:30" }));
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");
  expectRound(13);
  expect(screen.getByRole("slider", { name: "Time in round" })).toHaveValue("27");

  await user.click(screen.getByRole("tab", { name: "Stats" }));
  await user.click(screen.getByRole("button", { name: "Watch round 12, 0:02" }));
  expectRound(12);
  expect(screen.getByRole("slider", { name: "Time in round" })).toHaveValue("0");

  await user.click(screen.getByRole("tab", { name: "Stats" }));
  await user.click(screen.getByRole("button", { name: "Watch round 13, 1:40" }));
  expect(screen.getByRole("slider", { name: "Time in round" })).toHaveValue("90");
});

it("opens the Replay on a clean clock, without float noise, for a kill at 5.1 seconds", async () => {
  const { user } = await openStatsTab({
    stats: {
      ...duels,
      pairs: duels.pairs.map((pair) => pair.player_ids[1] === "cy" && pair.player_ids[0] === "ana"
        ? { ...pair, fights: [{ ...pair.fights[0], at: at(12, 5.1) }, ...pair.fights.slice(1)] }
        : pair),
    },
  });
  await user.click(await screen.findByRole("button", { name: /Ana against Cy/ }));
  await user.click(screen.getByRole("button", { name: "Watch round 12, 0:05" }));
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("slider", { name: "Time in round" })).toHaveValue("2.1");
});

it("keeps the open cell, the view and the numbers when going to the Replay and back", async () => {
  const { user, duelsRequests } = await openStatsTab();
  await user.click(await screen.findByRole("button", { name: /Ana against Cy/ }));
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  expect(screen.queryByRole("table")).not.toBeInTheDocument();

  await user.click(screen.getByRole("tab", { name: "Stats" }));
  expect(screen.getByRole("region", { name: /Ana vs Cy/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /Ana against Cy/ })).toHaveAttribute("aria-expanded", "true");

  await user.click(screen.getByRole("tab", { name: "Economy" }));
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  await user.click(screen.getByRole("tab", { name: "Stats" }));
  expect(screen.getByRole("tab", { name: "Economy", selected: true })).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "Duels" }));
  expect(screen.getByRole("region", { name: /Ana vs Cy/ })).toBeVisible();
  expect(duelsRequests()).toBe(1);
});

it("keeps the open cell after Watch and going back, and moves focus to the Replay tab", async () => {
  const { user } = await openStatsTab();
  await user.click(await screen.findByRole("button", { name: /Ana against Cy/ }));
  await user.click(screen.getByRole("button", { name: "Watch round 13, 0:30" }));
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveFocus();

  await user.click(screen.getByRole("tab", { name: "Stats" }));
  expect(screen.getByRole("region", { name: /Ana vs Cy/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Watch round 12, 0:02" }));
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveFocus();
});

it("says in the open pair's heading when the pair played fewer rounds together than the game counted", async () => {
  const { user } = await openStatsTab();
  await user.click(await screen.findByRole("button", { name: /^0 - 1, of 1 round, Ben against Unknown player/ }));
  const open = screen.getByRole("region", { name: /Ben vs Unknown player/ });
  expect(within(open).getByRole("heading")).toHaveTextContent(/^Ben vs Unknown player - 1 fight of 1 round$/);
});

it("opens the start of the round when a fight has no time", async () => {
  const { user } = await openStatsTab({
    detail: {
      ...detail,
      rounds: (detail.rounds ?? []).map((round) => round.number === 12
        ? { ...round, started_at: null, missing: { started_at: "The start of this round was not recorded." } }
        : round),
    },
  });
  await user.click(await screen.findByRole("button", { name: /Ana against Cy/ }));
  const open = screen.getByRole("region", { name: /Ana vs Cy/ });
  const [first, second] = within(open).getAllByRole("listitem");
  expect(first.querySelector(".duels-time")).toHaveTextContent("Time unknown");
  expect(within(first).getByRole("button")).toHaveAccessibleName("Watch round 12 from the start");
  expect(within(second).getByRole("button")).toHaveAccessibleName(/^Watch round 13, /);
  await user.click(within(open).getByRole("button", { name: "Watch round 12 from the start" }));
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");
  expectRound(12);
});

it("says so when a player is listed on both teams, and leaves them out of the grid", async () => {
  await openStatsTab({
    stats: {
      ...duels,
      rosters: duels.rosters.map((roster) => roster.team_id === "b"
        ? { ...roster, players: [...roster.players, player("ana", "b", "Ana", "Jett")] }
        : roster),
    },
  });
  const grid = await screen.findByRole("table");
  // The row of team headings, the opponents' row and Ben's row.
  expect(within(grid).getAllByRole("row")).toHaveLength(3);
  expect(within(grid).queryByRole("rowheader", { name: /Ana/ })).not.toBeInTheDocument();
  expect(within(grid).getByRole("rowheader")).toHaveTextContent("Ben, Sage");
  expect(screen.getByText("Ana is listed on both teams, so their fights are not shown.")).toBeVisible();
});

it("says which rounds the left-out kills come from, even when they are outside the rounds counted", async () => {
  await openStatsTab({
    stats: {
      ...duels,
      counted_over: scope(12),
      excluded_kills: [{ ...duels.excluded_kills[0], round_number: 13 }],
    },
  });
  await screen.findByRole("table");
  expect(screen.getByText("Fights won - lost, 1 round")).toBeVisible();
  expect(screen.getByText("1 kill in round 13 left out because a player's team could not be confirmed.")).toBeVisible();
});

it("lists each round that kills were left out of", async () => {
  const kill = duels.excluded_kills[0];
  await openStatsTab({
    stats: {
      ...duels,
      excluded_kills: [
        { ...kill, round_number: 13 },
        { ...kill, round_number: 12 },
        { ...kill, round_number: 13, reason: "ambiguous_team" },
      ],
    },
  });
  await screen.findByRole("table");
  expect(screen.getByText("3 kills left out because a player's team could not be confirmed: 1 in round 12, 2 in round 13.")).toBeVisible();
});

// Invented five-a-side game: every coach player met every opponent in both rounds.
const fiveASide: components["schemas"]["DuelStats"] = (() => {
  const names = ["One", "Two", "Three", "Four", "Five"];
  const side = (team: string, prefix: string) => names.map((name, index) => player(`${prefix}${index}`, team, `${prefix.toUpperCase()}${name}`, "Jett"));
  const ours = side("a", "n");
  const theirs = side("b", "s");
  return {
    ...duels,
    rosters: [
      { game_id: gameId, team_id: "a", players: ours },
      { game_id: gameId, team_id: "b", players: theirs },
    ],
    pairs: ours.flatMap((mine) => theirs.map((other) => ({
      player_ids: [mine.player_id, other.player_id] as [string, string],
      fight_count: 1,
      wins_by_player: { [mine.player_id]: 1, [other.player_id]: 0 },
      counted_over: scope(12, 13),
      missing: {},
      fights: [{ game_id: gameId, round_number: 12, at: at(12, 5), killer_id: mine.player_id, victim_id: other.player_id }],
    }))),
    excluded_kills: [],
  };
})();

it("fits five opponents in the panel, so the grid never scrolls sideways", async () => {
  const { user } = await openStatsTab({ stats: fiveASide });
  const grid = await screen.findByRole("table");
  const box = grid.closest<HTMLElement>(".duels-scroll")!;
  // Nothing to scroll, so no scrolling region for the keyboard to stop on.
  expect(box).not.toHaveAttribute("data-scrolls-sideways");
  expect(box).not.toHaveAttribute("tabindex");
  expect(screen.queryByRole("region", { name: /Fights grid/ })).not.toBeInTheDocument();
  // Each opponent has a column of its own, sized in the stylesheet; the names down the side take what is left.
  expect(grid.style.getPropertyValue("--duels-cols")).toBe("5");
  expect(grid.querySelectorAll("col.duels-col")).toHaveLength(5);
  // Five opponents, each with a heading of their own, after the two team headings.
  const players = within(grid).getAllByRole("columnheader").filter((cell) => !cell.classList.contains("duels-team-head"));
  expect(players).toHaveLength(5);
  expect(within(grid).getAllByRole("rowheader")).toHaveLength(5);

  // The list of fights is not inside the grid's box, so it keeps the full width of the pane.
  await user.click(within(grid).getAllByRole("button")[0]);
  const open = screen.getByRole("region", { name: /NOne vs SOne/ });
  expect(box).not.toContainElement(open);
  expect(open.closest(".duels-scroll")).toBeNull();
});

it("asks for both teams when the game has only one", async () => {
  await openStatsTab({ detail: { ...detail, game: { ...detail.game, teams: [detail.game.teams[0]] } } });
  expect(await screen.findByText("Both teams are needed to show fights.")).toBeVisible();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
});

it("switches between Duels and Economy inside Stats, with the arrow, Home and End keys", async () => {
  const { user } = await openStatsTab();
  await screen.findByRole("table");
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  expect(await screen.findByRole("group", { name: "Choose a round on the chart" })).toBeVisible();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Duels" }));
  expect(await screen.findByRole("table")).toBeVisible();

  const duelsTab = screen.getByRole("tab", { name: "Duels" });
  duelsTab.focus();
  await user.keyboard("{ArrowRight}");
  expect(screen.getByRole("tab", { name: "Economy", selected: true })).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(screen.getByRole("tab", { name: "Duels", selected: true })).toHaveFocus();
  await user.keyboard("{ArrowLeft}");
  expect(screen.getByRole("tab", { name: "Economy", selected: true })).toHaveFocus();
  await user.keyboard("{Home}");
  expect(screen.getByRole("tab", { name: "Duels", selected: true })).toHaveFocus();
  await user.keyboard("{End}");
  expect(screen.getByRole("tab", { name: "Economy", selected: true })).toHaveFocus();
  // Each view is headed with its name, as on the prototype's Stats boards.
  expect(screen.getByRole("heading", { name: "Economy" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Duels" })).not.toBeInTheDocument();
  await user.keyboard("{Home}");
  expect(screen.getByRole("heading", { name: "Duels" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Economy" })).not.toBeInTheDocument();
});

it("leaves keys pressed in the Stats panel to the panel, and keeps the drawing shortcuts on the map", async () => {
  const { user } = await openStatsTab();
  const tools = within(screen.getByRole("toolbar", { name: "Drawing tools" }));
  const move = tools.getByRole("button", { name: "Move" });
  expect(move).toHaveAttribute("aria-pressed", "true");

  within(await screen.findByRole("table")).getAllByRole("button")[0].focus();
  await user.keyboard("p");
  expect(move).toHaveAttribute("aria-pressed", "true");
  const undo = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
  screen.getByRole("tab", { name: "Duels" }).dispatchEvent(undo);
  expect(undo.defaultPrevented).toBe(false);

  move.focus();
  await user.keyboard("p");
  expect(tools.getByRole("button", { name: "Pen" })).toHaveAttribute("aria-pressed", "true");
});

it("explains a failed request", async () => {
  await openStatsTab({ statsResponse: () => Response.json({ detail: "The match feed could not be read." }, { status: 503 }) });
  expect(await screen.findByRole("alert")).toHaveTextContent("The match feed could not be read.");
});

it("chooses a round on the round player from the Economy chart, and follows the round player", async () => {
  const { user, economyRequests } = await openStatsTab();
  await screen.findByRole("table");
  // The buys are read once when the game opens, for the round bar's glow and hover card (D-057).
  expect(economyRequests()).toBe(1);
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  const chart = await screen.findByRole("group", { name: "Choose a round on the chart" });
  expect(economyRequests()).toBe(1);

  // The round player starts on the first round, which the chart marks as chosen.
  expectRound(12);
  expect(within(chart).getByRole("button", { name: /^Round 12\./ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("region", { name: "North bought, round 12" })).toBeVisible();

  await user.click(within(chart).getByRole("button", { name: /^Round 13\./ }));
  expectRound(13);
  expect(within(chart).getByRole("button", { name: /^Round 13\./ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("region", { name: "North bought, round 13" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Economy", selected: true })).toBeVisible();

  // Choosing on the round player moves the chart too, and a trip to the Replay does not ask the service again.
  await pickRound(user, "Round 12");
  expect(within(chart).getByRole("button", { name: /^Round 12\./ })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  await user.click(screen.getByRole("tab", { name: "Stats" }));
  expect(await screen.findByRole("region", { name: "North bought, round 12" })).toBeVisible();
  expect(economyRequests()).toBe(1);
});

it("rewinds when the coach picks the current Economy column again", async () => {
  const { user } = await openStatsTab();
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  const chart = await screen.findByRole("group", { name: "Choose a round on the chart" });
  const chosen = within(chart).getByRole("button", { name: /^Round 12\./ });
  const slider = screen.getByRole("slider", { name: "Time in round" });
  fireEvent.change(slider, { target: { value: 15 } });
  expect(slider).toHaveValue("15");
  expect(chosen).toHaveAttribute("aria-pressed", "true");
  await user.click(chosen);
  expect(chosen).toHaveAttribute("aria-pressed", "true");
  expect(slider).toHaveValue("0");
});

it("keeps the round result out of Economy's picker and shows the score in Replay's details", async () => {
  const { user } = await openStatsTab();
  const closeRounds = () => user.click(roundButton());
  // The picker names the winner where results are shown. The score belongs to Replay's round details.
  let rounds = await openRounds(user);
  expect(rounds.getByRole("list", { name: "Team colours" })).toHaveTextContent("North won");
  expect(rounds.getByRole("radio", { name: "Round 12, North" })).toHaveAccessibleDescription(/how it ended unavailable/);
  await closeRounds();

  await user.click(screen.getByRole("tab", { name: "Economy" }));
  await screen.findByRole("group", { name: "Choose a round on the chart" });
  expectRound(12);
  rounds = await openRounds(user);
  expect(rounds.queryByRole("list", { name: "Team colours" })).not.toBeInTheDocument();
  expect(screen.queryByText("Score after")).not.toBeInTheDocument();
  const neutral = rounds.getByRole("radio", { name: "Round 12" });
  expect(neutral).not.toHaveAccessibleDescription(/how it ended/);
  expect(neutral.closest("label")).not.toHaveAttribute("data-team");
  expect(screen.queryByText("Winner")).not.toBeInTheDocument();
  expect(screen.queryByText(/how it ended unavailable/)).not.toBeInTheDocument();
  await pickRound(user, "Round 13");
  expectRound(13);
  rounds = await openRounds(user);
  expect(rounds.queryByRole("list", { name: "Team colours" })).not.toBeInTheDocument();
  expect(screen.queryByText("Score after")).not.toBeInTheDocument();
  await closeRounds();

  await user.click(screen.getByRole("tab", { name: "Duels" }));
  rounds = await openRounds(user);
  expect(rounds.getByRole("list", { name: "Team colours" })).toHaveTextContent("North won");
  expect(rounds.getByRole("radio", { name: "Round 13, North" })).toHaveAccessibleDescription(/how it ended unavailable/);
  await closeRounds();
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  rounds = await openRounds(user);
  expect(rounds.queryByRole("list", { name: "Team colours" })).not.toBeInTheDocument();
  expect(screen.queryByText("Winner")).not.toBeInTheDocument();
  expect(screen.queryByText(/how it ended unavailable/)).not.toBeInTheDocument();
  await closeRounds();
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  const details = within(screen.getByRole("complementary", { name: "Round details" }));
  expect(details.getByText("Score after round 13: North 9, South 4")).toHaveClass("sr-only");
  rounds = await openRounds(user);
  expect(rounds.getByRole("list", { name: "Team colours" })).toHaveTextContent("North won");
  expect(rounds.getByRole("radio", { name: "Round 13, North" })).toHaveAccessibleDescription(/how it ended unavailable/);
});

// Invented places for the four players, the same in every round the tests read.
const placed = (id: string, team: string, name: string, agent: string, x: number) => ({
  ...player(id, team, name, agent), at: at(12, 0), previous_event_at: null, position: { x, y: 200 }, alive: true,
  weapon: null, abilities: [],
});
const kill = (round: number, seconds: number, killer: string, victim: string) => (
  { kind: "kill" as const, time_recorded: true, at: at(round, seconds), killer_id: killer, victim_id: victim }
);

it("shows the fights of the cell pointed at on the Stats map, and not the Replay's players", async () => {
  const { user } = await openStatsTab({
    timeline: {
      game_id: gameId, round_number: 12, missing: {}, alive: [], star_uses: [], events: [],
      players: [placed("ana", "a", "Ana", "Jett", 100), placed("cy", "b", "Cy", "Omen", 900)],
    },
  });
  const map = within(screen.getByRole("region", { name: "Stats map" }));
  // No words on the map until a cell is pointed at: the table is the way in.
  await screen.findByRole("table");
  expect(document.querySelector(".review-map-key")).toBeNull();
  expect(map.queryByRole("button", { name: /Ana/ })).not.toBeInTheDocument();
  expect(map.queryByText(/Teal: /)).not.toBeInTheDocument();

  const cell = await screen.findByRole("button", { name: /^2 - 1, Ana against Cy/ });
  await user.hover(cell);
  // The pair, by name. Lines and tags explain themselves.
  expect(map.getByText("Ana vs Cy")).toBeVisible();
  expect(await map.findByRole("img", { name: "Round 12: Ana killed Cy" })).toHaveAttribute("data-team", "coach");
  expect((await map.findAllByRole("img", { name: /^Round 13: / })).map((fight) => fight.getAttribute("aria-label"))).toEqual([
    "Round 13: Cy killed Ana", "Round 13: Ana killed Cy",
  ]);
  expect(map.getByRole("img", { name: "Round 13: Cy killed Ana" })).toHaveAttribute("data-team", "opponent");
  // All three fights share one midpoint, so their round tags are one tag and none is hidden under another.
  expect(map.getAllByText(/^R1[23]/).map((tag) => tag.textContent)).toEqual(["R12, R13"]);

  await user.unhover(cell);
  expect(map.queryByText("Ana vs Cy")).not.toBeInTheDocument();
  expect(map.queryByRole("img")).not.toBeInTheDocument();
});

it("a successful Economy retry also restores Replay for the same round", async () => {
  const { user } = await openStatsTab({ failFirstRound: true });
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  const map = within(screen.getByRole("region", { name: "Stats map" }));
  await user.click(await map.findByRole("button", { name: "Try again" }));
  expect(await map.findByText("No kill was recorded in round 12.")).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  expect(screen.getByRole("button", { name: "Play" })).toBeEnabled();
  expect(screen.queryAllByText("Round 12 didn't load.")).toHaveLength(0);
});

it("shows every kill of the chosen round on the Economy map, and says which kills have no place", async () => {
  const { user } = await openStatsTab({
    timeline: {
      game_id: gameId, round_number: 12, missing: {}, alive: [], star_uses: [],
      players: [placed("ana", "a", "Ana", "Jett", 100), placed("cy", "b", "Cy", "Omen", 900)],
      roster: [player("ana", "a", "Ana", "Jett"), player("cy", "b", "Cy", "Omen"), player("dee", "b", "Dee", "Raze")],
      events: [kill(12, 4, "ana", "cy"), kill(12, 20, "ana", "dee")],
    },
  });
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  const map = within(screen.getByRole("region", { name: "Stats map" }));
  expect(await map.findByRole("img", { name: "0:04: Ana killed Cy" })).toHaveAttribute("data-team", "coach");
  // The round bar says which round it is, so the map adds no words of its own.
  expect(document.querySelector(".review-map-key")).toBeNull();
  expect(map.getByText("0:04")).toBeVisible();
  // Dee has no recorded place, so that kill is not drawn and the map says so.
  expect(map.queryByRole("img", { name: "0:20: Ana killed Dee" })).not.toBeInTheDocument();
  expect(map.getByText("1 kill not drawn: where the players were was not recorded.")).toBeVisible();
});

it("keeps self-kills off the Economy kill map", async () => {
  const { user } = await openStatsTab({
    timeline: {
      game_id: gameId, round_number: 12, missing: {}, alive: [], star_uses: [],
      players: [placed("ana", "a", "Ana", "Jett", 100)],
      events: [{ ...kill(12, 4, "ana", "ana"), label: "selfkill" }],
    },
  });
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  const map = within(screen.getByRole("region", { name: "Stats map" }));
  expect(await map.findByText("No kill was recorded in round 12.")).toBeVisible();
});

it("says when no kill was recorded in the chosen round, without a key for kills it cannot show", async () => {
  const { user } = await openStatsTab({
    timeline: { game_id: gameId, round_number: 12, missing: {}, alive: [], star_uses: [], events: [], players: [placed("ana", "a", "Ana", "Jett", 100)] },
  });
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  const map = within(screen.getByRole("region", { name: "Stats map" }));
  expect(await map.findByText("No kill was recorded in round 12.")).toBeVisible();
  expect(map.queryByText(/Tag: the time in the round/)).not.toBeInTheDocument();
});

it("says the kills are unavailable, not that none were recorded, when a round has no event list", async () => {
  const { user } = await openStatsTab({
    timeline: {
      game_id: gameId, round_number: 12, missing: {}, alive: [], star_uses: [], events: null, players: [placed("ana", "a", "Ana", "Jett", 100)],
    },
  });
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  const map = within(screen.getByRole("region", { name: "Stats map" }));
  expect(await map.findByText("The kills of round 12 are unavailable.")).toBeVisible();
  expect(map.queryByText(/No kill was recorded/)).not.toBeInTheDocument();
  expect(map.queryByText(/Tag: the time in the round/)).not.toBeInTheDocument();
});

it("combines the time tags of Economy kills that share a midpoint, so each stays readable", async () => {
  const { user } = await openStatsTab({
    timeline: {
      game_id: gameId, round_number: 12, missing: {}, alive: [], star_uses: [],
      players: [placed("ana", "a", "Ana", "Jett", 100), placed("cy", "b", "Cy", "Omen", 900)],
      roster: [player("ana", "a", "Ana", "Jett"), player("cy", "b", "Cy", "Omen")],
      events: [kill(12, 4, "ana", "cy"), kill(12, 20, "cy", "ana")],
    },
  });
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  const map = within(screen.getByRole("region", { name: "Stats map" }));
  expect(await map.findByText("0:04, 0:20")).toBeVisible();
  expect(map.getAllByRole("img")).toHaveLength(2);
});

it("shows both teams' buys over a hovered round, coach's team first, and never the round's result", async () => {
  // Give the invented rounds a known ending, so a result in the card would show.
  const { user, economyRequests } = await openStatsTab({
    detail: { ...detail, rounds: detail.rounds?.map(round => ({ ...round, end_reason: "explosion" })) ?? null },
  });
  const card = () => document.querySelector<HTMLElement>(".round-buy-card");
  const rounds = await openRounds(user);
  const chip = (number: number) => rounds.getByRole("radio", { name: `Round ${number}, North` });
  // Each chip glows in the coach's team's kind: North's full buy in round 12. A pistol round has no glow.
  await waitFor(() => expect(chip(12).parentElement).toHaveAttribute("data-buy", "full"));
  expect(chip(13).parentElement).not.toHaveAttribute("data-buy");
  expect(chip(12)).toHaveAccessibleDescription("spike exploded. North full buy, South eco");

  await user.hover(chip(12).parentElement!);
  expect(card()).toHaveAccessibleName("Round 12 player loadouts");
  const teams = [...card()!.querySelectorAll(".round-buy-team")];
  expect(teams.map((team) => team.getAttribute("data-team"))).toEqual(["coach", "opponent"]);
  expect(teams[0]).toHaveTextContent("North, Attack: Full buy21,000");
  expect(teams[1]).toHaveTextContent("South, Defense: Eco9,000");
  expect(teams[0].querySelector(".round-buy-kind")).toHaveAttribute("data-buy", "full");
  expect(card()).not.toHaveTextContent(/won|exploded/);
  await user.hover(chip(13).parentElement!);
  expect(card()).toHaveAccessibleName("Round 13 player loadouts");
  expect(card()!.querySelector(".round-buy-team")).toHaveTextContent("Pistol round");
  await user.unhover(chip(13).parentElement!);
  await waitFor(() => expect(card()).toBeNull());
  // From the keyboard too. Hovering any number of rounds asks the service nothing more.
  act(() => chip(12).focus());
  expect(card()).toHaveAccessibleName("Round 12 player loadouts");
  expect(economyRequests()).toBe(1);
});

it("keeps the focused buy card and its return chip when the pointer crosses another round", async () => {
  const { user } = await openStatsTab();
  const rounds = await openRounds(user);
  const chip = rounds.getByRole("radio", { name: "Round 12, North" });
  const other = rounds.getByRole("radio", { name: "Round 13, North" });
  act(() => chip.focus());
  await user.keyboard("{Enter}");
  const card = screen.getByRole("region", { name: "Round 12 player loadouts" });
  await waitFor(() => expect(card).toHaveFocus());
  await user.hover(other.parentElement!);
  expect(card).toHaveFocus();
  expect(chip).toHaveAttribute("aria-details", card.id);
  await user.keyboard("{Escape}");
  expect(chip).toHaveFocus();
  expect(document.querySelector(".round-buy-card")).toBeNull();
});

it("does not open a buy card when swiping the list of rounds", async () => {
  const { user } = await openStatsTab();
  const chip = (await openRounds(user)).getByRole("radio", { name: "Round 12, North" }).parentElement!;
  fireEvent.pointerEnter(chip, { pointerType: "touch" });
  fireEvent.pointerDown(chip, { pointerType: "touch", clientX: 180 });
  expect(document.querySelector(".round-buy-card")).toBeNull();
  fireEvent.pointerMove(chip, { pointerType: "touch", clientX: 145 });
  fireEvent.pointerCancel(chip, { pointerType: "touch" });
  fireEvent.pointerLeave(chip, { pointerType: "touch" });
  expect(document.querySelector(".round-buy-card")).toBeNull();
});

it("keeps a tapped round's buy card until the next tap elsewhere", async () => {
  const { user } = await openStatsTab();
  const rounds = await openRounds(user);
  const chip = () => rounds.getByRole("radio", { name: "Round 12, North" }).parentElement!;
  const card = () => document.querySelector(".round-buy-card");
  fireEvent.pointerEnter(chip(), { pointerType: "touch" });
  fireEvent.pointerDown(chip(), { pointerType: "touch" });
  fireEvent.pointerUp(chip(), { pointerType: "touch" });
  fireEvent.pointerLeave(chip(), { pointerType: "touch" });
  fireEvent.click(chip().querySelector("input")!, { detail: 1 });
  expect(card()).toHaveAccessibleName("Round 12 player loadouts");
  fireEvent.pointerDown(document.body, { pointerType: "touch" });
  expect(card()).toBeNull();
});

it("says in the card when the buys could not be loaded, and never guesses a glow", async () => {
  const { user } = await openStatsTab({
    economyResponse: () => Response.json({ detail: "The buys could not be read." }, { status: 503 }),
  });
  const chip = (await openRounds(user)).getByRole("radio", { name: "Round 12, North" });
  await user.hover(chip.parentElement!);
  await waitFor(() => expect(document.querySelector(".round-buy-card")).toHaveTextContent("The buys could not be loaded. The buys could not be read."));
  expect(chip.parentElement).not.toHaveAttribute("data-buy");
});

it("retries once if Economy opened while the round bar's request was pending", async () => {
  let fail!: () => void;
  const pending = new Promise<Response>(resolve => {
    fail = () => resolve(Response.json({ detail: "The buys could not be read." }, { status: 503 }));
  });
  const respond = vi.fn().mockReturnValueOnce(pending).mockImplementation(() => Response.json(economy));
  const { user, economyRequests } = await openStatsTab({ economyResponse: respond });
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  expect(economyRequests()).toBe(1);
  await act(async () => fail());
  expect(await screen.findByRole("region", { name: "North bought, round 12" })).toBeVisible();
  expect(economyRequests()).toBe(2);
  await user.click(screen.getByRole("tab", { name: "Duels" }));
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  expect(economyRequests()).toBe(2);
});

it("explains a failed Economy request", async () => {
  const { user, economyRequests } = await openStatsTab({
    economyResponse: () => Response.json({ detail: "The buys could not be read." }, { status: 503 }),
  });
  await screen.findByRole("table");
  await waitFor(() => expect(economyRequests()).toBe(1));
  // Opening the Economy view after the failure asks once more, not in a loop.
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the economy. The buys could not be read.");
  expect(economyRequests()).toBe(2);
});

/** The centre of each face of a kill on the map, the killer's first, in the map's board units. */
function faceCentres(kill: HTMLElement) {
  const killer = kill.querySelector("foreignObject")!;
  const [x, y] = kill.querySelector(".stats-kill-dead")!.getAttribute("transform")!.match(/-?[\d.]+/g)!.map(Number);
  return [{
    x: Number(killer.getAttribute("x")) + Number(killer.getAttribute("width")) / 2,
    y: Number(killer.getAttribute("y")) + Number(killer.getAttribute("height")) / 2,
  }, { x, y }];
}

it("draws a kill where both players were at or before it, never from a place recorded after it", async () => {
  const sample = (id: string, team: string, name: string, agent: string, seconds: number, x: number) => ({
    ...placed(id, team, name, agent, x), at: at(12, seconds),
  });
  const { user } = await openStatsTab({
    timeline: {
      game_id: gameId, round_number: 12, missing: {}, alive: [], star_uses: [],
      players: [
        // Ana is next recorded 4 seconds after the kill, far away: the Replay glides her there, the kill does not.
        sample("ana", "a", "Ana", "Jett", 0, -2000), sample("cy", "b", "Cy", "Omen", 0, 2000),
        // Two places for Cy at the moment of the kill: the first was sent before the kill changed anything.
        sample("cy", "b", "Cy", "Omen", 4, 1000), sample("cy", "b", "Cy", "Omen", 4, 3000),
        sample("ana", "a", "Ana", "Jett", 8, 2000),
      ],
      roster: [player("ana", "a", "Ana", "Jett"), player("cy", "b", "Cy", "Omen")],
      events: [kill(12, 4, "ana", "cy")],
    },
  });
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  const map = within(screen.getByRole("region", { name: "Stats map" }));
  const drawn = await map.findByRole("img", { name: "0:04: Ana killed Cy" });
  const project = mapProjection(getMapByName("Ascent")!, "attacker").project;
  const [killer, victim] = faceCentres(drawn);
  expect(killer.x).toBeCloseTo(project({ x: -2000, y: 200 }).x);
  expect(killer.y).toBeCloseTo(project({ x: -2000, y: 200 }).y);
  expect(victim.x).toBeCloseTo(project({ x: 1000, y: 200 }).x);
  expect(victim.y).toBeCloseTo(project({ x: 1000, y: 200 }).y);
});

it("joins round tags that would cover each other on screen, and keeps tags apart that do not", async () => {
  const { user } = await openStatsTab({
    timeline: {
      game_id: gameId, round_number: 12, missing: {}, alive: [], star_uses: [],
      // Ana's and Ben's kills cross the map a few pixels apart; Ben's second is far from both.
      players: [
        placed("ana", "a", "Ana", "Jett", -2000), placed("cy", "b", "Cy", "Omen", 2000),
        { ...placed("ben", "a", "Ben", "Sage", -2000), position: { x: -2000, y: 300 } },
        { ...placed("dee", "b", "Dee", "Raze", 2000), position: { x: 2000, y: 300 } },
      ],
      roster: [player("ana", "a", "Ana", "Jett"), player("cy", "b", "Cy", "Omen"), player("ben", "a", "Ben", "Sage"),
        player("dee", "b", "Dee", "Raze")],
      events: [kill(12, 4, "ana", "cy"), kill(12, 20, "ben", "dee"), kill(12, 30, "ben", "ana")],
    },
  });
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  const map = within(screen.getByRole("region", { name: "Stats map" }));
  await map.findAllByRole("img");
  expect(document.querySelectorAll(".stats-kill-tag")).toHaveLength(2);
  expect(map.getByText("0:04, 0:20")).toBeVisible();
  expect(map.getByText("0:30")).toBeVisible();
});
