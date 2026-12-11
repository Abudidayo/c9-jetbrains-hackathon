import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { GameReview } from "../GameReview";

type HeatStats = components["schemas"]["HeatStats"];
type HeatLayer = components["schemas"]["HeatLayer"];

// Invented practice game on Ascent: North attacks in round 12 and defends in round 13.
const side = (team_id: string, value: "attacker" | "defender") =>
  ({ team_id, side: value, credits: null, loadout_value: null, missing: {} });
const detail: components["schemas"]["GameDetail"] = {
  game: {
    ...inventedGame,
    teams: [
      { id: "a", name: "North", rounds_won: 1, missing: {} },
      { id: "b", name: "South", rounds_won: 1, missing: {} },
    ],
  },
  rounds: [12, 13].map((number) => ({
    number,
    started_at: `2030-01-01T${number}:00:00Z`,
    ended_at: `2030-01-01T${number}:01:30Z`,
    winner_team_id: "a",
    end_reason: null,
    teams: number === 12 ? [side("a", "attacker"), side("b", "defender")] : [side("a", "defender"), side("b", "attacker")],
    missing: {},
  })),
  missing: {},
};
const gameId = inventedGame.id;
const path = `/games/${encodeURIComponent(gameId)}`;

// Invented counts.
const layer = (unit: HeatLayer["unit"], cells: [number, number, number][], extra: Partial<HeatLayer> = {}): HeatLayer => ({
  unit,
  total: cells.reduce((sum, [, , count]) => sum + count, 0),
  unplaced: 0,
  cells: cells.map(([cell_x, cell_y, count]) => ({ cell_x, cell_y, count })),
  missing: {},
  ...extra,
});
const missingLayer = (unit: HeatLayer["unit"]): HeatLayer => ({
  unit, total: null, unplaced: null, cells: [], missing: { total: "No round was counted.", unplaced: "No round was counted." },
});
const scope = (...round_numbers: number[]) => ({
  games: round_numbers.length ? [{ game_id: gameId, round_numbers }] : [], round_count: round_numbers.length,
});
const layers = (positions: HeatLayer, kills = layer("kills", [[1, 1, 2]]), deaths = layer("deaths", [])) => ({ positions, kills, deaths });

function heat(overrides: Partial<HeatStats> = {}, roundsCounted = [12, 13]): HeatStats {
  return {
    game_ids: [gameId],
    map: "Ascent",
    rule: { unit: "moments", cell_size: 400, lead_seconds: 2, summary: "Invented rule." },
    filters: { side: "attacker", part: null, rounds: null, team_id: null, player_ids: null, show: ["positions", "kills", "deaths"] },
    grid: { cell_size: 400, bounds: { min_x: -4000, max_x: 4000, min_y: -4000, max_y: 4000 }, missing: {} },
    counted_over: scope(...roundsCounted),
    excluded_rounds: [],
    unassigned: 0,
    teams: [
      {
        team_id: "a", counted_over: scope(...roundsCounted), missing: {},
        ...layers(layer("moments", [[0, 0, 9], [1, 0, 4], [-3, 2, 1]])),
        players: [
          { player_id: "ana", team_id: "a", name: "Ana", agent: "Jett", counted_over: scope(...roundsCounted), missing: {},
            ...layers(layer("moments", [[0, 0, 9], [1, 0, 4]])) },
          { player_id: "ben", team_id: "a", name: "Ben", agent: "Sage", counted_over: scope(), missing: {},
            ...layers(missingLayer("moments"), missingLayer("kills"), missingLayer("deaths")) },
        ],
      },
      {
        team_id: "b", counted_over: scope(...roundsCounted), missing: {},
        ...layers(layer("moments", [])),
        players: [
          { player_id: "cy", team_id: "b", name: "Cy", agent: "Omen", counted_over: scope(...roundsCounted), missing: {},
            ...layers(layer("moments", [])) },
        ],
      },
    ],
    ...overrides,
  };
}

// Another invented game on Ascent with North, one on Bind, and one on Ascent without North.
const otherGames = [
  { ...inventedGame, id: "invented:ascent-two", started_at: "2030-02-01T12:00:00Z", teams: detail.game.teams },
  { ...inventedGame, id: "invented:bind", map: "Bind", teams: detail.game.teams },
  { ...inventedGame, id: "invented:ascent-others", teams: [{ id: "x", name: "East", rounds_won: 2, missing: {} }] },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openHeatmap(answer: (url: URL) => Response | Promise<Response> = () => Response.json(heat())) {
  const user = userEvent.setup();
  const asked: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === `/api${path}`) return Response.json(detail);
    if (url === "/api/work/my-team") return Response.json({ detail: "No saved work here yet." }, { status: 404 });
    if (url === `/api/work${path}/drawings`) return Response.json({ detail: "No saved work here yet." }, { status: 404 });
    if (url === "/api/games") return Response.json({ games: [detail.game, ...otherGames], unreadable: [] });
    if (url.startsWith(`/api${path}/rounds/`)) return Response.json({ game_id: gameId, round_number: 12, players: [], events: [], missing: {} });
    if (url.includes("/stats/heatmap")) {
      const parsed = new URL(url, "http://localhost");
      asked.push(parsed);
      return answer(parsed);
    }
    throw new Error(`Unexpected URL: ${url}`);
  }));
  render(
    <MemoryRouter initialEntries={[`/library${path}`]}>
      <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
    </MemoryRouter>,
  );
  return { user, asked };
}

async function heatmapTab(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("tab", { name: "Heatmap" }));
  return within(screen.getByRole("complementary", { name: "Heatmap filters" }));
}

const params = (url: URL) => Object.fromEntries([...new Set(url.searchParams.keys())].map((key) => [key, url.searchParams.getAll(key).join(",")]));

it("shows where the coach's team was on attack, with what it was counted over", async () => {
  const { user, asked } = openHeatmap();
  const panel = await heatmapTab(user);
  expect(await screen.findByText(/14 moments over 2 rounds of this game\./, { selector: ".heat-key" })).toBeVisible();
  expect(asked.map((url) => url.pathname)).toEqual([`/api${path}/stats/heatmap`]);
  expect(params(asked[0])).toEqual({ side: "attacker" });

  expect(panel.getByRole("button", { name: "North" })).toHaveAttribute("aria-pressed", "true");
  expect(panel.getByRole("button", { name: "South" })).toHaveAttribute("aria-pressed", "false");
  expect(panel.getByRole("button", { name: "Whole team" })).toHaveAttribute("aria-pressed", "true");
  expect(panel.getByRole("button", { name: "Attack" })).toHaveAttribute("aria-pressed", "true");
  expect(panel.getByRole("button", { name: "Whole round" })).toHaveAttribute("aria-pressed", "true");
  expect(panel.getByRole("button", { name: "Positions" })).toHaveAttribute("aria-pressed", "true");
  // The unit is a moment, never time, and the screen says how positions are known.
  expect(screen.getByText(/Positions are known only when something happened/)).toBeVisible();
  expect(screen.getByText("Counts from 2 seconds before the barriers drop.")).toBeVisible();
  expect(document.body).not.toHaveTextContent(/time spent/i);
  // A text alternative for the heat names the busiest places.
  expect(screen.getByText(/Heat map of North on attack: 14 moments over 2 rounds of this game\. Busiest places: near .+, 9 moments;/))
    .toBeInTheDocument();
});

it("says plainly when the picture is built from too few rounds, and not when it is built from enough", async () => {
  const { user } = openHeatmap();
  await heatmapTab(user);
  expect(await screen.findByText(
    "Built from 2 rounds and 14 moments - too few to read much into. A clear picture needs at least 5 rounds and 30 moments.",
  )).toBeVisible();
  cleanup();

  const rounds = [1, 2, 3, 4, 5, 6];
  const full = heat({}, rounds);
  full.teams[0].positions = layer("moments", [[0, 0, 30], [1, 1, 12]]);
  const second = openHeatmap(() => Response.json(full));
  await heatmapTab(second.user);
  expect(await screen.findByText(/42 moments over 6 rounds of this game\./, { selector: ".heat-key" })).toBeVisible();
  expect(screen.queryByText(/too few to read much into/)).not.toBeInTheDocument();
});

it("shows a player with no counted round as not recorded, never as zero, and an empty layer as empty", async () => {
  const { user } = openHeatmap();
  const panel = await heatmapTab(user);
  const ben = await panel.findByRole("button", { name: "Ben, not recorded" });
  expect(within(ben).getByText("Not recorded")).toBeVisible();
  expect(within(ben).queryByText("0")).not.toBeInTheDocument();
  expect(panel.getByRole("button", { name: "Ana, 13 moments over 2 rounds" })).toBeVisible();

  await user.click(panel.getAllByRole("button", { name: "Ben" })[0]);
  expect(screen.getByText("Not recorded: Ben played no counted rounds on attack in this game.")).toBeVisible();

  await user.click(panel.getByRole("button", { name: "South" }));
  expect(screen.getByText("South have no moments on attack in this game.")).toBeVisible();
});

it("redraws a team, player or layer change from the answer it has, and asks again only for a new side or part", async () => {
  const { user, asked } = openHeatmap(() => Response.json(heat({
    excluded_rounds: [{ game_id: gameId, round_number: 13, team_id: null, reason: "no_plant" }],
  })));
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments over 2 rounds/, { selector: ".heat-key" });

  await user.click(panel.getByRole("button", { name: "Kills" }));
  expect(screen.getByText(/2 kills over 2 rounds of this game\./, { selector: ".heat-key" })).toBeVisible();
  expect(screen.getByText("Each kill is drawn where the killer was last recorded, at or before the kill.")).toBeVisible();
  await user.click(panel.getAllByRole("button", { name: "Ana" })[0]);
  await user.click(panel.getByRole("button", { name: "South" }));
  expect(asked).toHaveLength(1);

  await user.click(panel.getByRole("button", { name: "Defense" }));
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(params(asked[1])).toEqual({ side: "defender" });
  await user.click(panel.getByRole("button", { name: "After the plant" }));
  await waitFor(() => expect(asked).toHaveLength(3));
  expect(params(asked[2])).toEqual({ side: "defender", part: "after_plant" });
  expect(await screen.findByText("Left out: round 13 (no plant).")).toBeVisible();

  // Back to filters already counted: no new question.
  await user.click(panel.getByRole("button", { name: "Whole round" }));
  await user.click(panel.getByRole("button", { name: "Attack" }));
  expect(asked).toHaveLength(3);
});

it("picks rounds in the round bar, only on the side shown", async () => {
  const { user, asked } = openHeatmap();
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Pick rounds" }));
  expect(panel.getByRole("button", { name: "Pick rounds" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Pick rounds in the round bar below.")).toBeVisible();
  expect(asked).toHaveLength(1);

  const bar = within(screen.getByRole("region", { name: "Pick rounds for the heat map" }));
  // North defends in round 13, so only round 12 can be picked for North on attack.
  expect(bar.getByRole("checkbox", { name: "Round 13: not on the side shown" })).toBeDisabled();
  await user.click(bar.getByRole("checkbox", { name: "Round 12, North" }));
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(params(asked[1])).toEqual({ side: "attacker", round: "12" });
  expect(panel.getByText("round picked")).toBeVisible();

  await user.click(panel.getByRole("button", { name: "Clear" }));
  expect(await screen.findByText("Pick rounds in the round bar below.")).toBeVisible();
  await user.click(panel.getByRole("button", { name: "All rounds" }));
  expect(screen.getByRole("region", { name: "Round selection" })).toBeVisible();
});

it("adds other games on this map only, and turns Pick rounds off for them", async () => {
  const { user, asked } = openHeatmap((url) => url.pathname === "/api/stats/heatmap"
    ? Response.json(heat({ game_ids: [gameId, "invented:ascent-two"] }))
    : Response.json(heat()));
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Pick rounds" }));
  await user.click(panel.getByRole("button", { name: "Select games" }));

  const dialog = within(await screen.findByRole("dialog", { name: "Games in the heat map, North on Ascent" }));
  const rows = await dialog.findAllByRole("checkbox");
  // This game, always in, and the other North game on Ascent. Not the Bind game, nor the Ascent game without North.
  expect(rows).toHaveLength(2);
  expect(rows[0]).toBeDisabled();
  await user.click(rows[1]);
  await user.click(dialog.getByRole("button", { name: "Done" }));

  await waitFor(() => expect(asked.at(-1)?.pathname).toBe("/api/stats/heatmap"));
  expect(params(asked.at(-1)!)).toEqual({ game_id: `${gameId},invented:ascent-two`, side: "attacker" });
  expect(await screen.findByText(/14 moments over 2 rounds of these games\./, { selector: ".heat-key" })).toBeVisible();
  expect(panel.getByRole("button", { name: /Pick rounds/ })).toHaveAttribute("aria-disabled", "true");
  expect(panel.getByRole("button", { name: "All rounds" })).toHaveAttribute("aria-pressed", "true");
  expect(panel.getByRole("button", { name: "2 games" })).toHaveAttribute("aria-pressed", "true");
});

it("mentions moments with no recorded position and kills or deaths with no team", async () => {
  const answer = heat({ unassigned: 3 });
  answer.teams[0].positions = { ...answer.teams[0].positions!, unplaced: 2 };
  const { user } = openHeatmap(() => Response.json(answer));
  const panel = await heatmapTab(user);
  expect(await screen.findByText("2 moments had no recorded position, so they are not drawn.")).toBeVisible();
  await user.click(panel.getByRole("button", { name: "Deaths" }));
  expect(screen.getByText("3 kills or deaths are on neither team's map, as the player's team was not recorded in that round."))
    .toBeVisible();
  expect(screen.getByText("North have no deaths on attack in this game.")).toBeVisible();
});

it("says when the heat could not be counted, and asks again on request", async () => {
  let fail = true;
  const { user, asked } = openHeatmap(() => fail
    ? Response.json({ detail: "Selected games are on different maps" }, { status: 422 })
    : Response.json(heat()));
  await heatmapTab(user);
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Could not count where players were. Selected games are on different maps");
  fail = false;
  await user.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(/14 moments over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(asked).toHaveLength(2);
});

it("keeps the filters after a trip to the Replay", async () => {
  const { user, asked } = openHeatmap();
  let panel = await heatmapTab(user);
  await screen.findByText(/14 moments/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Kills" }));
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  panel = await heatmapTab(user);
  expect(panel.getByRole("button", { name: "Kills" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText(/2 kills over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(asked).toHaveLength(1);
});
