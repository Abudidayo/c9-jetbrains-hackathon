import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { MAP_SIZE } from "../../map/projection";
import { useMapImage, type MapImageState } from "../../map/useMapImage";
import { GameReview } from "../GameReview";
import { openRounds } from "../roundPlayer.testing";

// The map picture, loaded unless a test says otherwise. jsdom loads no pictures, so the hook is replaced.
vi.mock(import("../../map/useMapImage"), () => ({ useMapImage: vi.fn() }));
// jsdom cannot read a picture's pixels, so the floor is not known, as when the browser cannot read them.
vi.mock(import("../../map/floor"), async (importOriginal) => ({ ...await importOriginal(), readFloor: () => null }));
// A real team's logo, installed. The other tests' teams are invented and keep their initials.
vi.mock(import("../../teams/installedLogos"), () => ({ installedTeamLogos: { "188": "/logos/cloud9.png" } }));
const picture = (): HTMLImageElement => Object.assign(document.createElement("img"), { src: "/invented/ascent.png" });
const loadedPicture = (): MapImageState => ({ image: picture(), status: "loaded" });
beforeEach(() => {
  vi.mocked(useMapImage).mockImplementation(loadedPicture);
});

type HeatStats = components["schemas"]["HeatStats"];
type HeatLayer = components["schemas"]["HeatLayer"];

// Invented practice game on Ascent: North defends in round 12 and attacks in round 13.
const side = (team_id: string, value: string | null) =>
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
    score_after: null,
    teams: number === 12 ? [side("a", "defender"), side("b", "attacker")] : [side("a", "attacker"), side("b", "defender")],
    missing: {},
  })),
  missing: {},
};
const gameId = inventedGame.id;
const path = `/games/${encodeURIComponent(gameId)}`;

// Invented counts. Each layer names the rounds it was counted over, rounds 12 and 13 unless a test says otherwise.
const scope = (...round_numbers: number[]) => ({
  games: round_numbers.length ? [{ game_id: gameId, round_numbers }] : [], round_count: round_numbers.length,
});
const layer = (unit: HeatLayer["unit"], cells: [number, number, number][], extra: Partial<HeatLayer> = {}): HeatLayer => ({
  unit,
  total: cells.reduce((sum, [, , count]) => sum + count, 0),
  unplaced: 0,
  cells: cells.map(([cell_x, cell_y, count]) => ({ cell_x, cell_y, count })),
  counted_over: scope(12, 13),
  missing: {},
  ...extra,
});
const missingLayer = (unit: HeatLayer["unit"]): HeatLayer => ({
  unit, total: null, unplaced: null, cells: [], counted_over: scope(),
  missing: { total: "No round was counted.", unplaced: "No round was counted." },
});
/** The three layers of a team or player, each counted over the rounds given. */
const layers = (rounds: number[], positions: HeatLayer, kills = layer("kills", [[1, 1, 2]]), deaths = layer("deaths", [])) => {
  const over = (item: HeatLayer) => item.total === null ? item : { ...item, counted_over: scope(...rounds) };
  return { positions: over(positions), kills: over(kills), deaths: over(deaths) };
};

// The filters the service echoes for a request, as it applies them.
function echoed(url: URL): HeatStats["filters"] {
  const rounds = url.searchParams.getAll("round").map(Number);
  return {
    side: (url.searchParams.get("side") as "defender" | "attacker" | null),
    part: (url.searchParams.get("part") as "before_plant" | "after_plant" | null),
    rounds: rounds.length ? rounds : null,
    team_id: null,
    player_ids: null,
    show: ["positions", "kills", "deaths"],
  };
}

/** The invented answer, with the filters and games of the request it answers. */
const answerFor = (url: URL, overrides: Partial<HeatStats> = {}) => {
  const games = url.searchParams.getAll("game_id");
  return Response.json(heat({ filters: echoed(url), ...(games.length ? { game_ids: games } : {}), ...overrides }));
};

function heat(overrides: Partial<HeatStats> = {}, roundsCounted = [12, 13]): HeatStats {
  return {
    game_ids: [gameId],
    map: "Ascent",
    rule: { unit: "moments", cell_size: 400, lead_seconds: 2, summary: "Invented rule." },
    filters: { side: "defender", part: null, rounds: null, team_id: null, player_ids: null, show: ["positions", "kills", "deaths"] },
    grid: { cell_size: 400, bounds: { min_x: -4000, max_x: 4000, min_y: -4000, max_y: 4000 }, missing: {} },
    counted_over: scope(...roundsCounted),
    excluded_rounds: [],
    unassigned: 0,
    unassigned_by_kind: [],
    teams: [
      {
        team_id: "a", counted_over: scope(...roundsCounted), missing: {},
        ...layers(roundsCounted, layer("moments", [[0, 0, 9], [1, 0, 4], [-3, 2, 1]])),
        players: [
          { player_id: "ana", team_id: "a", name: "Ana", agent: "Jett", counted_over: scope(...roundsCounted), missing: {},
            ...layers(roundsCounted, layer("moments", [[0, 0, 9], [1, 0, 4]])) },
          { player_id: "ben", team_id: "a", name: "Ben", agent: "Sage", counted_over: scope(), missing: {},
            ...layers([], missingLayer("moments"), missingLayer("kills"), missingLayer("deaths")) },
        ],
      },
      {
        team_id: "b", counted_over: scope(...roundsCounted), missing: {},
        ...layers(roundsCounted, layer("moments", [])),
        players: [
          { player_id: "cy", team_id: "b", name: "Cy", agent: "Omen", counted_over: scope(...roundsCounted), missing: {},
            ...layers(roundsCounted, layer("moments", [])) },
        ],
      },
    ],
    ...overrides,
  };
}

// Two other invented games on Ascent with North, one on Bind, one on Ascent without North, and one whose map is
// written "ascent": the service compares map names exactly, so it cannot be combined with an "Ascent" game. Last, one
// on Ascent with North among the coach's own games, which the Library lists apart from the invented ones.
const otherGames = [
  { ...inventedGame, id: "invented:ascent-two", started_at: "2030-02-01T12:00:00Z", teams: detail.game.teams },
  { ...inventedGame, id: "invented:ascent-three", started_at: "2030-03-01T12:00:00Z", teams: detail.game.teams },
  { ...inventedGame, id: "invented:bind", map: "Bind", teams: detail.game.teams },
  { ...inventedGame, id: "invented:ascent-others", teams: [{ id: "x", name: "East", rounds_won: 2, missing: {} }] },
  { ...inventedGame, id: "invented:ascent-lower", map: "ascent", teams: detail.game.teams },
  { ...inventedGame, id: "local:ascent", source: "local", teams: detail.game.teams },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openHeatmap(answer: (url: URL) => Response | Promise<Response> = (url) => answerFor(url), game = detail, lineups: Record<string, string[]> = {}) {
  const user = userEvent.setup();
  const asked: URL[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === `/api${path}`) return Response.json(game);
    if (url === "/api/work/my-team") return Response.json({ detail: "No saved work here yet." }, { status: 404 });
    if (url === `/api/work${path}/drawings`) return Response.json({ detail: "No saved work here yet." }, { status: 404 });
    if (url.startsWith("/api/teams/lineups?")) return Response.json(lineups);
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

it("shows where the coach's team was on defense, with what it was counted over", async () => {
  const { user, asked } = openHeatmap();
  const panel = await heatmapTab(user);
  expect(await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(asked.map((url) => url.pathname)).toEqual([`/api${path}/stats/heatmap`]);
  expect(params(asked[0])).toEqual({ side: "defender" });

  expect(panel.getByRole("button", { name: "North" })).toHaveAttribute("aria-pressed", "true");
  expect(panel.getByRole("button", { name: "South" })).toHaveAttribute("aria-pressed", "false");
  expect(panel.getByRole("button", { name: "Whole team" })).toHaveAttribute("aria-pressed", "true");
  expect(panel.getByRole("button", { name: "Defense" })).toHaveAttribute("aria-pressed", "true");
  expect(panel.getByRole("button", { name: "Whole round" })).toHaveAttribute("aria-pressed", "true");
  expect(panel.getByRole("button", { name: "Positions" })).toHaveAttribute("aria-pressed", "true");
  // The unit is a moment, never time, and the screen says how positions are known.
  // In a few words on screen, the whole of it on hover and for a screen reader.
  const howKnown = screen.getByText("Recorded moments only").parentElement!;
  expect(howKnown).toHaveAttribute("title", expect.stringMatching(/^Positions are known only when something happened/));
  expect(howKnown.title).toContain("Counts from 2 seconds before the barriers drop, starting where each player stood then.");
  expect(document.body).not.toHaveTextContent(/time spent/i);
  // A text alternative for the heat names the busiest places.
  expect(screen.getByText(/Heat map of North: 14 moments on defense over 2 rounds\. Busiest places: near .+, 9 moments;/))
    .toBeInTheDocument();
});

it("says plainly when the picture is built from too few rounds, and not when it is built from enough", async () => {
  const { user } = openHeatmap();
  await heatmapTab(user);
  expect(await screen.findByText(
    "Too few to read much into: needs 5 rounds and 30 moments",
  )).toBeVisible();
  cleanup();

  const rounds = [1, 2, 3, 4, 5, 6];
  const full = heat({}, rounds);
  full.teams[0].positions = layer("moments", [[0, 0, 30], [1, 1, 12]], { counted_over: scope(...rounds) });
  const second = openHeatmap(() => Response.json(full));
  await heatmapTab(second.user);
  expect(await screen.findByText(/42 moments on defense over 6 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(screen.queryByText(/too few to read much into/)).not.toBeInTheDocument();
});

it("shows a player with no counted round as not recorded, never as zero, and an empty layer as empty", async () => {
  const { user } = openHeatmap();
  const panel = await heatmapTab(user);
  const ben = await panel.findByRole("button", { name: "Ben, not recorded" });
  expect(within(ben).getByText("Not recorded")).toBeVisible();
  expect(within(ben).queryByText("0")).not.toBeInTheDocument();
  expect(panel.getByRole("button", { name: "Ana, 13 moments over 2 rounds, too few to read much into" })).toBeVisible();

  await user.click(panel.getAllByRole("button", { name: "Ben" })[0]);
  expect(screen.getByText("Not recorded: Ben played no counted rounds on defense in this game.")).toBeVisible();

  await user.click(panel.getByRole("button", { name: "South" }));
  expect(screen.getByText("South have no moments on defense over 2 rounds.")).toBeVisible();
});

it("redraws a team, player or layer change from the answer it has, and asks again only for a new side or part", async () => {
  const { user, asked } = openHeatmap(() => Response.json(heat({
    excluded_rounds: [{ game_id: gameId, round_number: 13, team_id: null, reason: "no_plant" }],
  })));
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" });

  await user.click(panel.getByRole("button", { name: "Kills" }));
  expect(screen.getByText(/2 kills on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(screen.getByText("Each kill is drawn where the killer was last recorded, at or before the kill.")).toBeVisible();
  await user.click(panel.getAllByRole("button", { name: "Ana" })[0]);
  await user.click(panel.getByRole("button", { name: "South" }));
  expect(asked).toHaveLength(1);

  await user.click(panel.getByRole("button", { name: "Attack" }));
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(params(asked[1])).toEqual({ side: "attacker" });
  await user.click(panel.getByRole("button", { name: "After the plant" }));
  await waitFor(() => expect(asked).toHaveLength(3));
  expect(params(asked[2])).toEqual({ side: "attacker", part: "after_plant" });
  expect(await screen.findByText("Left out: round 13 (no plant).")).toBeVisible();

  // Back to filters already counted: no new question.
  await user.click(panel.getByRole("button", { name: "Whole round" }));
  await user.click(panel.getByRole("button", { name: "Defense" }));
  expect(asked).toHaveLength(3);
});

it("picks rounds in the player's rounds pop-up, only on the side shown", async () => {
  const { user, asked } = openHeatmap();
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments/, { selector: ".heat-key" });
  const player = within(screen.getByRole("region", { name: "Round player" }));
  // Off the Replay the time and playing change nothing, so they are left out and keep their room.
  expect(screen.getByRole("region", { name: "Round player" })).toHaveAttribute("data-idle");
  await user.click(panel.getByRole("button", { name: "Pick rounds" }));
  expect(panel.getByRole("button", { name: "Pick rounds" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("No rounds picked", { selector: ".heat-empty" })).toBeVisible();
  expect(asked).toHaveLength(1);

  // Pick rounds opens the rounds pop-up of the player. Its round button says how many are picked, and stepping through
  // rounds has no use while picking.
  const pop = within(screen.getByRole("dialog", { name: "Pick rounds" }));
  const roundButton = player.getByRole("button", { name: "0 rounds picked" });
  expect(roundButton).toHaveAttribute("aria-expanded", "true");
  expect(player.queryByRole("button", { name: "Previous round" })).not.toBeInTheDocument();
  expect(player.queryByRole("button", { name: "Next round" })).not.toBeInTheDocument();
  // North attacks in round 13, so only round 12 can be picked for North on defense.
  expect(pop.getByRole("checkbox", { name: "Round 13: not on the side shown" })).toHaveAttribute("aria-disabled", "true");
  await user.click(pop.getByRole("checkbox", { name: "Round 12, North" }));
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(params(asked[1])).toEqual({ side: "defender", round: "12" });
  // Picking leaves the pop-up open.
  expect(screen.getByRole("dialog", { name: "Pick rounds" })).toBeVisible();
  expect(pop.getByRole("checkbox", { name: "Round 12, North" })).toBeChecked();
  expect(pop.getByText("1 of 1 picked")).toBeInTheDocument();
  expect(player.getByRole("button", { name: "1 round picked" })).toBeVisible();

  await user.click(pop.getByRole("button", { name: "Clear" }));
  expect(await screen.findByText("No rounds picked", { selector: ".heat-empty" })).toBeVisible();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Pick rounds" })).not.toBeInTheDocument();
  // Esc goes back to what opened the pop-up: Pick rounds first, and the round button the next time.
  expect(panel.getByRole("button", { name: "Pick rounds" })).toHaveFocus();
  await user.click(player.getByRole("button", { name: "0 rounds picked" }));
  expect(screen.getByRole("dialog", { name: "Pick rounds" })).toBeVisible();
  await user.keyboard("{Escape}");
  expect(player.getByRole("button", { name: "0 rounds picked" })).toHaveFocus();
  await user.click(player.getByRole("button", { name: "0 rounds picked" }));

  await user.click(panel.getByRole("button", { name: "All rounds" }));
  expect(screen.queryByRole("dialog", { name: "Pick rounds" })).not.toBeInTheDocument();
  expect(player.getByRole("button", { name: /^Round 12(?: of \d+)?, pick a round$/ })).toBeVisible();
  // Off the Replay the time slider stays still, with or without Pick rounds.
  expect(screen.getByRole("slider", { name: "Time in round" })).toBeDisabled();
});

it("lets the keyboard inspect a blocked round without picking it", async () => {
  const { user, asked } = openHeatmap();
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Pick rounds" }));
  const blocked = screen.getByRole("checkbox", { name: "Round 13: not on the side shown" });
  act(() => screen.getByRole("checkbox", { name: "Round 12, North" }).focus());
  await user.tab();
  expect(blocked).toHaveFocus();
  const card = screen.getByRole("region", { name: "Round 13 player loadouts" });
  expect(card).toHaveTextContent("Can't be picked: not on the side shown");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(card).toHaveFocus());
  await user.keyboard("{Escape}");
  expect(blocked).toHaveFocus();
  expect(card).not.toBeInTheDocument();
  await user.keyboard(" ");
  expect(blocked).not.toBeChecked();
  await user.click(blocked);
  expect(blocked).not.toBeChecked();
  expect(asked).toHaveLength(1);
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
  // This game, always in, and the other North games on Ascent. Not the Bind game, the Ascent game without North, nor
  // the game on "ascent", which the service would refuse.
  expect(rows).toHaveLength(3);
  expect(rows[0]).toBeDisabled();
  // These invented games ended 1-1. Equal scores name no winner, so the result is unavailable, never a draw.
  expect(screen.getByRole("dialog", { name: "Games in the heat map, North on Ascent" })).not.toHaveTextContent(/Draw/);
  expect(dialog.getAllByText("Result unavailable")).toHaveLength(3);
  await user.click(rows[1]);
  await user.click(dialog.getByRole("button", { name: "Done" }));

  await waitFor(() => expect(asked.at(-1)?.pathname).toBe("/api/stats/heatmap"));
  expect(params(asked.at(-1)!)).toEqual({ game_id: `${gameId},invented:ascent-two`, side: "defender" });
  expect(await screen.findByText(/14 moments on defense over 2 rounds of these games/, { selector: ".heat-key" })).toBeVisible();
  expect(panel.getByRole("button", { name: /Pick rounds/ })).toHaveAttribute("aria-disabled", "true");
  expect(panel.getByRole("button", { name: "All rounds" })).toHaveAttribute("aria-pressed", "true");
  expect(panel.getByRole("button", { name: "2 games" })).toHaveAttribute("aria-pressed", "true");
});

it("mentions moments with no recorded position and kills with no team, each on its own layer", async () => {
  const answer = heat({ unassigned: 3, unassigned_by_kind: [{ kind: "kills", count: 3, rounds: scope(12, 13) }] });
  answer.teams[0].positions = { ...answer.teams[0].positions!, unplaced: 2 };
  const { user } = openHeatmap(() => Response.json(answer));
  const panel = await heatmapTab(user);
  expect(await screen.findByText(
    "2 more moments on defense over 2 rounds had no recorded position, so they are not drawn.",
  )).toBeVisible();
  await user.click(panel.getByRole("button", { name: "Kills" }));
  expect(screen.getByText("3 kills in rounds 12 and 13 have no recorded team, so they are on neither team's map."))
    .toBeVisible();
  // The kills with no team are not deaths, so the deaths are a real zero over the rounds counted.
  await user.click(panel.getByRole("button", { name: "Deaths" }));
  expect(screen.getByText("North have no deaths on defense over 2 rounds.")).toBeVisible();
  expect(screen.queryByText(/no recorded team/)).not.toBeInTheDocument();
});

it("never says a team had no deaths when a death has no recorded team, on the main map or the small maps", async () => {
  // North has no placed death over its counted rounds. Round 3 had no player records, and one death in it has no team.
  const answer = heat({
    excluded_rounds: [{ game_id: gameId, round_number: 3, team_id: null, reason: "no_player_records" }],
    unassigned: 1,
    unassigned_by_kind: [{ kind: "deaths", count: 1, rounds: scope(3) }],
  });
  const { user } = openHeatmap(() => Response.json(answer));
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments on defense/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Deaths" }));

  expect(screen.getByText(
    "No deaths on defense were placed for North over 2 rounds. 1 death in round 3 has no recorded team.",
    { selector: ".heat-empty" },
  )).toBeVisible();
  expect(document.body).not.toHaveTextContent(/have no deaths/);
  const ana = panel.getByRole("button", { name: "Ana, no deaths placed over 2 rounds. 1 death in round 3 has no recorded team" });
  expect(within(ana).getByText("None placed")).toBeVisible();
  expect(within(ana).queryByText("0")).not.toBeInTheDocument();
});

it("never says a team had none when a round left out of its count could hold some", async () => {
  const answer = heat({
    excluded_rounds: [{ game_id: gameId, round_number: 14, team_id: "a", reason: "side_not_recorded" }],
  });
  const { user } = openHeatmap(() => Response.json(answer));
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments on defense/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Deaths" }));
  expect(screen.getByText(
    "No deaths on defense were placed for North over 2 rounds. Rounds left out (below) may hold some.",
    { selector: ".heat-empty" },
  )).toBeVisible();
  expect(screen.getByText("Left out: round 14 (side not recorded).")).toBeVisible();
  expect(within(panel.getByRole("button", { name: /^Ana, no deaths placed over 2 rounds/ })).getByText("None placed"))
    .toBeVisible();

  // A round with no plant has no part after the plant, so it cannot hold one: that zero is real.
  cleanup();
  const second = openHeatmap((url) => answerFor(url, {
    excluded_rounds: [{ game_id: gameId, round_number: 13, team_id: null, reason: "no_plant" }],
  }));
  const again = await heatmapTab(second.user);
  await screen.findByText(/14 moments on defense/, { selector: ".heat-key" });
  await second.user.click(again.getByRole("button", { name: "After the plant" }));
  await second.user.click(again.getByRole("button", { name: "Deaths" }));
  expect(await screen.findByText("North have no deaths after the plant on defense over 2 rounds.")).toBeVisible();
});

it("says when the heat could not be counted, and asks again on request", async () => {
  let fail = true;
  const { user, asked } = openHeatmap((url) => fail
    ? Response.json({ detail: "The match feed could not be read." }, { status: 503 })
    : answerFor(url));
  await heatmapTab(user);
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Heat map didn't load. The match feed could not be read.");
  fail = false;
  await user.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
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
  expect(screen.getByText(/2 kills on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(asked).toHaveLength(1);
});

it("shows nothing on the small maps while Pick rounds waits for a pick, never the last answer's numbers", async () => {
  const { user, asked } = openHeatmap();
  const panel = await heatmapTab(user);
  expect(await panel.findByRole("button", { name: "Ana, 13 moments over 2 rounds, too few to read much into" })).toBeVisible();
  await user.click(panel.getByRole("button", { name: "Pick rounds" }));
  await user.click(panel.getByRole("button", { name: "Attack" }));

  expect(screen.getByText("No rounds picked", { selector: ".heat-empty" })).toBeVisible();
  expect(panel.getByText("No rounds picked")).toBeVisible();
  expect(panel.queryByRole("button", { name: /^Ana, / })).not.toBeInTheDocument();
  expect(screen.queryByText(/moments over/)).not.toBeInTheDocument();
  // The players can still be chosen.
  expect(panel.getByRole("button", { name: "Ana" })).toBeVisible();
  expect(asked).toHaveLength(1);
});

it("labels the picture shown with its own filters while a new one is counted, and says it is updating", async () => {
  let release: (() => void) | undefined;
  const { user } = openHeatmap((url) => {
    if (url.searchParams.get("side") !== "attacker") return answerFor(url);
    return new Promise((resolve) => { release = () => resolve(answerFor(url)); });
  });
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Attack" }));

  // The defense picture stays, dimmed, and says what it is: defense, not the attack the filters now ask for.
  await waitFor(() => expect(release).toBeDefined());
  expect(screen.getByText("Updating...")).toBeVisible();
  expect(document.querySelector(".heat-board")).toHaveAttribute("data-stale");
  expect(screen.getByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(screen.getByText(/Heat map of North: 14 moments on defense/)).toBeInTheDocument();
  expect(panel.getByRole("button", { name: "Ana, updating" })).toBeVisible();

  release!();
  expect(await screen.findByText(/Heat map of North: 14 moments on attack/)).toBeInTheDocument();
  expect(screen.getByText(/14 moments on attack over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(screen.queryByText("Updating...")).not.toBeInTheDocument();
  expect(document.querySelector(".heat-board")).not.toHaveAttribute("data-stale");
  expect(panel.getByRole("button", { name: "Ana, 13 moments over 2 rounds, too few to read much into" })).toBeVisible();
});

it("names the picked rounds and the part of the round from the answer itself", async () => {
  const { user } = openHeatmap((url) => answerFor(url, url.searchParams.has("round")
    ? { counted_over: scope(12), teams: heat({}, [12]).teams }
    : {}));
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Before the plant" }));
  expect(await screen.findByText(/14 moments on defense before the plant over 2 rounds/, { selector: ".heat-key" }))
    .toBeVisible();
  await user.click(panel.getByRole("button", { name: "Pick rounds" }));
  const bar = within(screen.getByRole("dialog", { name: "Pick rounds" }));
  await user.click(bar.getByRole("checkbox", { name: "Round 12, North" }));
  expect(await screen.findByText(/14 moments on defense before the plant over 1 picked round/, { selector: ".heat-key" }))
    .toBeVisible();
});

it("offers only rounds whose side is recorded in the service's words", async () => {
  // Round 14 says "Defense" and round 15 "defense": the service counts neither as defense, so neither can be picked.
  const rounds = [12, 14, 15].map((number) => ({
    ...detail.rounds![0],
    number,
    teams: [side("a", number === 12 ? "defender" : number === 14 ? "Defense" : "defense"), side("b", "attacker")],
  }));
  const { user } = openHeatmap(undefined, { ...detail, rounds });
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Pick rounds" }));
  const bar = within(screen.getByRole("dialog", { name: "Pick rounds" }));
  expect(bar.getByRole("checkbox", { name: "Round 12, North" })).toBeEnabled();
  expect(bar.getByRole("checkbox", { name: "Round 14: side not recorded" })).toHaveAttribute("aria-disabled", "true");
  expect(bar.getByRole("checkbox", { name: "Round 15: side not recorded" })).toHaveAttribute("aria-disabled", "true");
  await user.click(bar.getByRole("button", { name: "All" }));
  expect(bar.getByText("1 of 1 picked")).toBeInTheDocument();
});

it("matches the same five agents regardless of order and highlights the changed agent", async () => {
  const agents = ["Cypher", "Jett", "Omen", "Sova", "Viper"];
  const { user } = openHeatmap(undefined, detail, {
    [gameId]: agents,
    "invented:ascent-two": [...agents].reverse(),
    "invented:ascent-three": ["Breach", ...agents.slice(1)],
  });
  const panel = await heatmapTab(user);
  await user.click(panel.getByRole("button", { name: "Select games" }));
  const dialog = within(await screen.findByRole("dialog", { name: /Games in the heat map/ }));
  const same = dialog.getByRole("button", { name: "Same five agents" });
  await waitFor(() => expect(same).toBeEnabled());
  expect(dialog.getByRole("img", { name: "Breach" })).toHaveAttribute("data-changed");
  expect(dialog.getAllByRole("img", { name: "Jett" })).toHaveLength(3);
  await user.click(same);
  expect(same).toHaveAttribute("aria-pressed", "true");
  const [current, identical, changed] = dialog.getAllByRole("checkbox");
  expect(current).toBeChecked();
  expect(identical).toBeChecked();
  expect(changed).not.toBeChecked();
});

it("selects matching games in bulk and keeps other maps read-only", async () => {
  const { user } = openHeatmap();
  const panel = await heatmapTab(user);
  await user.click(panel.getByRole("button", { name: "Select games" }));
  const dialog = within(await screen.findByRole("dialog", { name: /Games in the heat map/ }));
  const all = await dialog.findByRole("button", { name: "All on Ascent" });
  await waitFor(() => expect(all).toBeEnabled());
  expect(dialog.getByRole("button", { name: "Same five agents" })).toBeDisabled();
  await user.click(all);
  expect(dialog.getAllByRole("checkbox", { checked: true })).toHaveLength(3);
  expect(all).toHaveAttribute("aria-pressed", "true");
  await user.click(dialog.getByRole("button", { name: /Other maps/ }));
  expect(dialog.getByText(/Bind/).closest("[aria-disabled]")).toHaveAttribute("aria-disabled", "true");
  expect(dialog.getAllByRole("checkbox")).toHaveLength(3);
  await user.click(dialog.getByRole("button", { name: "Clear" }));
  expect(dialog.getByRole("checkbox", { checked: true })).toBeDisabled();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: /Games in the heat map/ })).toBeNull();
});

it("asks once for a set of games, whatever order they were added in", async () => {
  const { user, asked } = openHeatmap();
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Select games" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Games in the heat map, North on Ascent" }));
  const [, two, three] = await dialog.findAllByRole("checkbox");
  const settle = async (count: number) => {
    await waitFor(() => expect(asked).toHaveLength(count));
    await waitFor(() => expect(screen.queryByText("Updating...")).not.toBeInTheDocument());
  };
  await user.click(two);
  await settle(2);
  await user.click(three);
  await settle(3);
  expect(params(asked[2]).game_id).toBe(`${gameId},invented:ascent-three,invented:ascent-two`);
  await user.click(two);
  await settle(4);
  await user.click(two);
  await screen.findByText(/over 2 rounds of these games/, { selector: ".heat-key" });
  expect(asked).toHaveLength(4);
});

it("keeps each team's games, so the Games button always matches the picker", async () => {
  const { user } = openHeatmap();
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Select games" }));
  let dialog = within(await screen.findByRole("dialog", { name: "Games in the heat map, North on Ascent" }));
  await user.click((await dialog.findAllByRole("checkbox"))[1]);
  await user.click(dialog.getByRole("button", { name: "Done" }));
  expect(panel.getByRole("button", { name: "2 games" })).toHaveAttribute("aria-pressed", "true");

  await user.click(panel.getByRole("button", { name: "South" }));
  expect(panel.getByRole("button", { name: "This game" })).toHaveAttribute("aria-pressed", "true");
  await user.click(panel.getByRole("button", { name: "Select games" }));
  dialog = within(await screen.findByRole("dialog", { name: "Games in the heat map, South on Ascent" }));
  const rows = await dialog.findAllByRole("checkbox");
  expect(rows.filter((row) => (row as HTMLInputElement).checked)).toHaveLength(1);
  await user.click(dialog.getByRole("button", { name: "Done" }));

  await user.click(panel.getByRole("button", { name: "North" }));
  expect(panel.getByRole("button", { name: "2 games" })).toHaveAttribute("aria-pressed", "true");
});

it("offers to go back to this game when the games cannot be combined", async () => {
  const { user, asked } = openHeatmap((url) => url.pathname === "/api/stats/heatmap"
    ? Response.json({ detail: "Selected games are on different maps" }, { status: 422 })
    : answerFor(url));
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Select games" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Games in the heat map, North on Ascent" }));
  await user.click((await dialog.findAllByRole("checkbox"))[1]);
  await user.click(dialog.getByRole("button", { name: "Done" }));

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Selected games are on different maps");
  expect(within(alert).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  await user.click(within(alert).getByRole("button", { name: "Back to this game" }));
  expect(await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(panel.getByRole("button", { name: "This game" })).toHaveAttribute("aria-pressed", "true");
  expect(asked).toHaveLength(2);
});

it("says a thin player's small map is thin without a badge over it, and writes Not recorded on the map itself", async () => {
  const answer = heat({}, [1, 2, 3, 4, 5, 6]);
  const busy = layer("moments", [[0, 0, 30], [1, 1, 12]], { counted_over: scope(1, 2, 3, 4, 5, 6) });
  answer.teams[0].players = [
    { ...answer.teams[0].players[0], positions: busy },
    { ...answer.teams[0].players[0], player_id: "dee", name: "Dee", counted_over: scope(1, 2), positions: layer("moments", [[0, 0, 3]], { counted_over: scope(1, 2) }) },
    answer.teams[0].players[1],
  ];
  const { user } = openHeatmap(() => Response.json(answer));
  const panel = await heatmapTab(user);
  const ana = await panel.findByRole("button", { name: "Ana, 42 moments over 6 rounds" });
  const dee = panel.getByRole("button", { name: "Dee, 3 moments over 2 rounds, too few to read much into" });
  // As on the board, no badge lies over a thin small map. Its label and hover text say it is thin.
  expect(within(dee).queryByText("Too few")).not.toBeInTheDocument();
  expect(dee).toHaveAttribute("title", "Over 2 rounds - too few to read much into");
  expect(ana).toHaveAttribute("title", "Over 6 rounds");

  const ben = panel.getByRole("button", { name: "Ben, not recorded" });
  expect(within(ben).getByText("Not recorded")).toHaveClass("heat-mini-missing");
});

it("counts each layer over its own rounds, so positions can be built from fewer rounds than kills", async () => {
  // Round 13 has no barrier time: it counts for kills and deaths, not for positions.
  const answer = heat({
    excluded_rounds: [{ game_id: gameId, round_number: 13, team_id: null, reason: "no_barrier_time_positions_only" }],
  });
  const north = answer.teams[0];
  north.positions = { ...north.positions!, counted_over: scope(12) };
  north.players[0] = { ...north.players[0], positions: { ...north.players[0].positions!, counted_over: scope(12) } };
  const { user } = openHeatmap(() => Response.json(answer));
  const panel = await heatmapTab(user);
  expect(await screen.findByText(/14 moments on defense over 1 round/, { selector: ".heat-key" })).toBeVisible();
  expect(screen.getByText("Too few to read much into: needs 5 rounds and 30 moments")).toBeVisible();
  expect(panel.getByRole("button", { name: "Ana, 13 moments over 1 round, too few to read much into" })).toBeVisible();
  expect(screen.getByText("Left out: round 13 (the barrier drop was not recorded).")).toBeVisible();

  await user.click(panel.getByRole("button", { name: "Kills" }));
  expect(screen.getByText(/2 kills on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(panel.getByRole("button", { name: "Ana, 2 kills over 2 rounds, too few to read much into" })).toBeVisible();
  expect(screen.queryByText(/Left out/)).not.toBeInTheDocument();
});

it("names a round with events but no player records in the left-out note", async () => {
  const { user } = openHeatmap(() => Response.json(heat({
    excluded_rounds: [{ game_id: gameId, round_number: 14, team_id: null, reason: "no_player_records" }],
  })));
  await heatmapTab(user);
  expect(await screen.findByText("Left out: round 14 (no player was recorded in it).")).toBeVisible();
});

it("says a kill whose place was not recorded happened, on the main map and the small map, never that there were none", async () => {
  const answer = heat();
  const placeless = layer("kills", [], { total: 0, unplaced: 1 });
  answer.teams[0].kills = placeless;
  answer.teams[0].players[0] = { ...answer.teams[0].players[0], kills: placeless };
  const { user } = openHeatmap(() => Response.json(answer));
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments on defense/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Kills" }));

  expect(screen.getByText("North have 1 kill on defense over 2 rounds, but its place was not recorded.", { selector: ".heat-empty" }))
    .toBeVisible();
  expect(document.body).not.toHaveTextContent(/no kills/);
  const ana = panel.getByRole("button", { name: "Ana, 1 kill over 2 rounds, but its place was not recorded" });
  expect(within(ana).getByText("Place not recorded")).toBeVisible();
  expect(within(ana).queryByText("0")).not.toBeInTheDocument();
});

it("shows the whole team, and says so, only while the player picked is not in the games shown", async () => {
  // Dee, an invented substitute, played only in the other game.
  const { user } = openHeatmap((url) => {
    if (url.pathname !== "/api/stats/heatmap") return answerFor(url);
    const answer = heat({ filters: echoed(url), game_ids: url.searchParams.getAll("game_id") });
    answer.teams[0].players.push({ ...answer.teams[0].players[0], player_id: "dee", name: "Dee",
      ...layers([12], layer("moments", [[2, 2, 5]], { counted_over: scope(12) })) });
    return Response.json(answer);
  });
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments on defense/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Select games" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Games in the heat map, North on Ascent" }));
  await user.click((await dialog.findAllByRole("checkbox"))[1]);
  await user.click(dialog.getByRole("button", { name: "Done" }));
  await user.click((await panel.findAllByRole("button", { name: "Dee" }))[0]);
  expect(await screen.findByText(/5 moments on defense over 1 round of these games/, { selector: ".heat-key" })).toBeVisible();

  await user.click(panel.getByRole("button", { name: "This game" }));
  expect(await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(panel.getByRole("button", { name: "Whole team" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Dee not in this game: whole team shown")).toBeVisible();
  expect(screen.getByText(/Heat map of North: 14 moments on defense/)).toBeInTheDocument();

  // With the substitute's game added again, the note is gone and the coach's pick is shown again.
  await user.click(panel.getByRole("button", { name: "Select games" }));
  const again = within(await screen.findByRole("dialog", { name: "Games in the heat map, North on Ascent" }));
  await user.click((await again.findAllByRole("checkbox"))[1]);
  await user.click(again.getByRole("button", { name: "Done" }));
  expect(await screen.findByText(/5 moments on defense over 1 round of these games/, { selector: ".heat-key" })).toBeVisible();
  expect(screen.queryByText(/is not in/)).not.toBeInTheDocument();
  expect(panel.getAllByRole("button", { name: "Dee" })[0]).toHaveAttribute("aria-pressed", "true");

  // Picking someone else clears the note for good.
  await user.click(panel.getByRole("button", { name: "This game" }));
  expect(await screen.findByText("Dee not in this game: whole team shown")).toBeVisible();
  await user.click(panel.getAllByRole("button", { name: "Ana" })[0]);
  expect(screen.queryByText(/is not in this game/)).not.toBeInTheDocument();
});

it("draws no heat without the map picture, and keeps the counts and the busiest places", async () => {
  vi.mocked(useMapImage).mockImplementation(() => ({ image: null, status: "failed" }));
  const { user } = openHeatmap();
  const panel = await heatmapTab(user);
  expect(await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(screen.getByText("Heat needs the map picture")).toBeVisible();
  expect(document.querySelector(".heat-spots")).toBeNull();
  expect(screen.queryByText("Less")).not.toBeInTheDocument();
  expect(screen.queryByText(/Point at a bright area/)).not.toBeInTheDocument();
  // The busiest places are written out instead.
  expect(screen.getByText(/^Busiest places: near .+, 9 moments;/, { selector: ".heat-places" })).toBeVisible();
  // The small maps keep their counts, with no heat.
  const ana = panel.getByRole("button", { name: "Ana, 13 moments over 2 rounds, too few to read much into" });
  expect(within(ana).getByText("13")).toBeVisible();
});

it("draws no heat while the map picture loads, and does not say it is missing", async () => {
  vi.mocked(useMapImage).mockImplementation(() => ({ image: null, status: "loading" }));
  const { user } = openHeatmap();
  await heatmapTab(user);
  expect(await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(document.querySelector(".heat-spots")).toBeNull();
  expect(screen.queryByText("Heat needs the map picture")).not.toBeInTheDocument();
});

it("dims the picture last shown, not the last one fetched, while a new one is counted", async () => {
  let release: (() => void) | undefined;
  const { user } = openHeatmap((url) => {
    if (url.searchParams.get("part") !== "before_plant") return answerFor(url);
    return new Promise((resolve) => { release = () => resolve(answerFor(url)); });
  });
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" });
  await user.click(panel.getByRole("button", { name: "Attack" }));
  await screen.findByText(/14 moments on attack over 2 rounds/, { selector: ".heat-key" });
  // Back to defense, already counted, then a part of the round not counted yet.
  await user.click(panel.getByRole("button", { name: "Defense" }));
  expect(screen.getByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  await user.click(panel.getByRole("button", { name: "Before the plant" }));

  await waitFor(() => expect(release).toBeDefined());
  expect(screen.getByText("Updating...")).toBeVisible();
  expect(screen.getByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
  expect(screen.getByText(/Heat map of North: 14 moments on defense/)).toBeInTheDocument();
  expect(screen.queryByText(/moments on attack/)).not.toBeInTheDocument();

  release!();
  expect(await screen.findByText(/14 moments on defense before the plant over 2 rounds/, { selector: ".heat-key" })).toBeVisible();
});

it("turns the heat, the small maps and the square pointed at with the map", async () => {
  // jsdom lays nothing out, so here a pixel on screen is a unit of the map.
  vi.stubGlobal("DOMPoint", class {
    x: number;
    y: number;
    constructor(x: number, y: number) { this.x = x; this.y = y; }
    matrixTransform() { return this; }
  });
  const { user } = openHeatmap();
  const panel = await heatmapTab(user);
  await screen.findByText(/14 moments on defense over 2 rounds/, { selector: ".heat-key" });
  const main = screen.getByRole("region", { name: "Heat map" });
  const ana = panel.getByRole("button", { name: /^Ana, 13 moments/ });
  const board = Object.assign(main.querySelector(".map-board")!, { getScreenCTM: () => ({ inverse: () => null }) });
  const spots = (map: Element) => [...map.querySelectorAll(".heat-spots circle")]
    .map((spot) => ({ x: Number(spot.getAttribute("cx")), y: Number(spot.getAttribute("cy")) }));
  const turned = (points: ReturnType<typeof spots>) =>
    points.map(({ x, y }) => ({ x: expect.closeTo(MAP_SIZE - x, 5), y: expect.closeTo(MAP_SIZE - y, 5) }));
  const [before, anaBefore] = [spots(main), spots(ana)];
  expect(before).toHaveLength(3);
  expect(anaBefore).toHaveLength(2);
  expect(ana.querySelector("svg")).toHaveAttribute("viewBox", "128 96 800 900");
  const pointAtBusiest = ([{ x, y }]: ReturnType<typeof spots>) => fireEvent.pointerMove(board, { clientX: x, clientY: y });
  pointAtBusiest(before);
  expect(within(main).getByText(/^9 moments in this square/)).toBeInTheDocument();

  // Turned from the keyboard, so the pointer is still over the map.
  screen.getByRole("button", { name: "Settings" }).focus();
  await user.keyboard("{Enter}");
  screen.getByRole("button", { name: "Defender side" }).focus();
  await user.keyboard("{Enter}");
  // The old spots are gone at once. They don't fade out on the turned map.
  expect(spots(main)).toEqual(turned(before));
  expect(spots(ana)).toEqual(turned(anaBefore));
  // Ana's small map leaves out the same edges of the map as before.
  expect(ana.querySelector("svg")).toHaveAttribute("viewBox", "96 28 800 900");
  // The heat is still kept to the floor of the picture as it is drawn now.
  const turn = (part: string) => main.querySelector(part)!.getAttribute("transform");
  expect(turn(".heat-spots mask image")).toBe(turn(".map-art"));
  expect(within(main).queryByText(/in this square/)).not.toBeInTheDocument();
  expect(main.querySelector(".heat-square")).toBeNull();
  pointAtBusiest(spots(main));
  expect(within(main).getByText(/^9 moments in this square/)).toBeInTheDocument();
});

it("shows a team's logo in the round player's key and on Heatmap's team and whole-team buttons", async () => {
  const [north, south] = detail.game.teams;
  const game = { ...detail, game: { ...detail.game, teams: [{ ...north, name: "Cloud9" }, south] } };
  const { user } = openHeatmap(undefined, game);
  const panel = await heatmapTab(user);
  const logo = (element: Element | null) => element?.querySelector("img.team-logo")?.getAttribute("src");

  const key = (await openRounds(user)).getByRole("list", { name: "Team colours" });
  expect(logo(within(key).getByText("Cloud9"))).toBe("/logos/cloud9.png");
  expect(within(key).getByText("South").querySelector(".review-monogram")).toHaveTextContent("S");
  expect(logo(panel.getByRole("button", { name: "Cloud9" }))).toBe("/logos/cloud9.png");
  expect(logo(await panel.findByRole("button", { name: "Whole team" }))).toBe("/logos/cloud9.png");
});

it("shows the victim, killer, round and last recorded point for deaths in the hovered team's square", async () => {
  vi.stubGlobal("DOMPoint", class {
    x: number;
    y: number;
    constructor(x: number, y: number) { this.x = x; this.y = y; }
    matrixTransform() { return this; }
  });
  const death: components["schemas"]["HeatDeath"] = {
    team_id: "a", game_id: gameId, round_number: 12, seconds_from_drop: 38, side: "defender", part: "after_plant",
    victim_id: "ana", victim: "Ana", victim_agent: "Jett", killer: "Cy", killer_agent: "Omen", label: "kill",
    cell_x: 0, cell_y: 0, position: { x: 180, y: 260 }, missing: {},
  };
  const { teams } = heat();
  teams[0].deaths = { ...layer("deaths", [[0, 0, 1]]), counted_over: scope(12, 13) };
  const { user } = openHeatmap(url => answerFor(url, { teams,
    death_details: [death, { ...death, team_id: "b", victim: "Other team" }, { ...death, cell_x: 1, victim: "Other cell" }],
  }));
  const panel = await heatmapTab(user);
  await user.click(panel.getByRole("button", { name: "Deaths" }));
  const main = screen.getByRole("region", { name: "Heat map" });
  const board = Object.assign(main.querySelector(".map-board")!, { getScreenCTM: () => ({ inverse: () => null }) });
  const spot = main.querySelector(".heat-slot[data-on=true] circle")!;
  fireEvent.pointerMove(board, { clientX: Number(spot.getAttribute("cx")), clientY: Number(spot.getAttribute("cy")) });
  const tip = main.querySelector(".heat-tip");
  expect(tip).toHaveTextContent("Ana (Jett) · Killed by Cy (Omen)");
  expect(tip).toHaveTextContent("Round 12 · 38s after drop · after the plant");
  expect(tip).not.toHaveTextContent(/Other team|Other cell/);
  expect(main.querySelectorAll(".heat-death-point")).toHaveLength(1);
  fireEvent.pointerLeave(main.querySelector(".heat-board")!);
  expect(main.querySelector(".heat-tip")).toBeNull();
});

describe("death details", () => {
  const death: components["schemas"]["HeatDeath"] = {
    team_id: "a", game_id: gameId, round_number: 12, seconds_from_drop: 38, side: "defender", part: "after_plant",
    victim_id: "ana", victim: "Ana", victim_agent: "Jett", killer: "Cy", killer_agent: "Omen", label: "kill",
    cell_x: 0, cell_y: 0, position: { x: 180, y: 260 }, missing: {},
  };

  async function showDeaths(deaths: components["schemas"]["HeatDeath"][], gameIds = [gameId]) {
    vi.stubGlobal("DOMPoint", class {
      x: number;
      y: number;
      constructor(x: number, y: number) { this.x = x; this.y = y; }
      matrixTransform() { return this; }
    });
    const { teams } = heat();
    teams[0].deaths = { ...layer("deaths", [[0, 0, deaths.length]]), counted_over: scope(12, 13) };
    const { user } = openHeatmap(url => answerFor(url, { teams, death_details: deaths, game_ids: gameIds }));
    const panel = await heatmapTab(user);
    await user.click(panel.getByRole("button", { name: "Deaths" }));
    const main = screen.getByRole("region", { name: "Heat map" });
    const board = Object.assign(main.querySelector(".map-board")!, { getScreenCTM: () => ({ inverse: () => null }) });
    const spot = main.querySelector(".heat-slot[data-on=true] circle")!;
    return { user, main, board, at: { clientX: Number(spot.getAttribute("cx")), clientY: Number(spot.getAttribute("cy")) } };
  }

  it("names each added game by its date and opponent, as the games picker does", async () => {
    // Invented: the second death is from another game added to the heat map, played on 1 Feb 2030 against South.
    const other = { ...death, game_id: "invented:ascent-two", victim: "Bo", round_number: 3 };
    const { main, board, at } = await showDeaths([death, other], [gameId, "invented:ascent-two"]);
    fireEvent.pointerMove(board, at);
    const tip = main.querySelector(".heat-tip")!;
    await waitFor(() => expect(tip).toHaveTextContent("1 Feb 2030 vs South · Round 3"));
    expect(tip).toHaveTextContent("This game · Round 12");
    expect(tip).not.toHaveTextContent(/Game \d/);
  });

  it("opens from the keyboard with Enter or Space and closes with Escape", async () => {
    const { user, main } = await showDeaths([death]);
    const area = within(main).getByRole("button", { name: /^1 death in this square.*Show who died/ });
    expect(main.querySelector(".heat-tip")).toBeNull();
    area.focus();
    await user.keyboard("{Enter}");
    const tip = main.querySelector(".heat-tip")!;
    expect(tip).toHaveTextContent("Ana (Jett) · Killed by Cy (Omen)");
    expect(tip).not.toHaveAttribute("aria-hidden");
    expect(area).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(main.querySelector(".heat-tip")).toBeNull();
    expect(area).toHaveFocus();
    await user.keyboard(" ");
    expect(main.querySelector(".heat-tip")).toHaveTextContent("Ana (Jett)");
  });

  it("closes on Escape when the mouse opened it and the focus is elsewhere", async () => {
    const { user, main, board, at } = await showDeaths([death]);
    fireEvent.pointerMove(board, { ...at, pointerType: "mouse" });
    expect(main.querySelector(".heat-tip")).toHaveTextContent("Ana (Jett)");
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard("{Escape}");
    expect(main.querySelector(".heat-tip")).toBeNull();
  });

  it("opens with a tap and stays open after the finger lifts, until Escape", async () => {
    const { main, board, at } = await showDeaths([death]);
    fireEvent.pointerDown(board, { ...at, pointerType: "touch" });
    fireEvent.pointerUp(board, { ...at, pointerType: "touch" });
    fireEvent.pointerLeave(main.querySelector(".heat-board")!, { pointerType: "touch" });
    expect(main.querySelector(".heat-tip")).toHaveTextContent("Ana (Jett) · Killed by Cy (Omen)");
    fireEvent.keyDown(main.querySelector(".heat-board")!, { key: "Escape" });
    expect(main.querySelector(".heat-tip")).toBeNull();
  });
});

it("says only that the map is not recorded when it isn't, never that the heat map failed", async () => {
  const { user, asked } = openHeatmap(() => Response.json({ detail: "Map not recorded" }, { status: 422 }),
    { ...detail, game: { ...detail.game, map: null } });
  const panel = await heatmapTab(user);
  await user.click(panel.getByRole("button", { name: "Deaths" }));
  expect(screen.getByText("Map not recorded", { selector: ".heat-missing" })).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(asked).toHaveLength(0);
});

it("names no busiest places to a screen reader on a map with no named places", async () => {
  const { user } = openHeatmap(undefined, { ...detail, game: { ...detail.game, map: "Uncharted" } });
  await heatmapTab(user);
  const words = await screen.findByText(/^Heat map of North: 14 moments/, { selector: ".sr-only" });
  expect(words).not.toHaveTextContent("Busiest places");
});
