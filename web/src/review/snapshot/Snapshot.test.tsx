import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState, type ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { useMapImage } from "../../map/useMapImage";
import { GameReview } from "../GameReview";
import { expectRound, pickRound, roundButton } from "../roundPlayer.testing";
import { ApiError, ownCopy } from "../../api/client";
import { keepSnapshotNote } from "./keptNote";
import { LITTLE_HOMIE_LATER, SnapshotNote } from "./SnapshotNote";
import { RoomContext } from "../../share/room";
import { MAP_LABEL, PICK_HINT } from "./SnapshotPicker";

// The map picture is loaded. jsdom loads no pictures, so the hook is replaced.
vi.mock(import("../../map/useMapImage"), () => ({ useMapImage: vi.fn() }));
vi.mock(import("../../map/floor"), async (importOriginal) => ({ ...await importOriginal(), readFloor: () => null }));

type EvaluationDocument = components["schemas"]["EvaluationDocument"];
type SnapshotBlock = components["schemas"]["SnapshotBlock"];
type EvaluationBlock = components["schemas"]["EvaluationBlock"];
type HeatLayer = components["schemas"]["HeatLayer"];
type AbilityUse = components["schemas"]["AbilityUse"];
type UtilityStats = components["schemas"]["UtilityStats"];

// Invented practice game on Ascent between two invented teams: North attacks in round 12 and defends in round 13.
const gameId = inventedGame.id;
const path = `/games/${encodeURIComponent(gameId)}`;
const evaluationPath = `/api/work${path}/evaluation`;
const side = (team_id: string, value: string) => ({ team_id, side: value, credits: null, loadout_value: null, missing: {} });
const detail: components["schemas"]["GameDetail"] = {
  game: {
    ...inventedGame,
    teams: [
      { id: "a", name: "North", rounds_won: 2, missing: {} },
      { id: "b", name: "South", rounds_won: 0, missing: {} },
    ],
  },
  rounds: [12, 13].map((number) => ({
    number,
    started_at: `2030-01-01T${number}:00:00Z`,
    ended_at: `2030-01-01T${number}:01:30Z`,
    winner_team_id: "a",
    end_reason: null,
    score_after: [{ team_id: "a", rounds_won: number - 11 }, { team_id: "b", rounds_won: 0 }],
    teams: [side("a", number === 12 ? "attacker" : "defender"), side("b", number === 12 ? "defender" : "attacker")],
    // Round 13's clock: the barriers drop 10 seconds in, the spike is planted at 0:50 and defused at 1:20. Round 12's
    // barrier drop was not recorded.
    clock: {
      round_seconds: 100, spike_seconds: 45,
      stretches: number === 13 ? [
        { shows: "buy_phase", starts: 0, zero_at: 10, unknown: null },
        { shows: "round", starts: 10, zero_at: 110, unknown: null },
        { shows: "spike", starts: 50, zero_at: 95, unknown: null },
        { shows: "spike_defused", starts: 80, zero_at: null, unknown: null },
      ] : [{ shows: "round", starts: 0, zero_at: null, unknown: "The barrier drop was not recorded for this round." }],
    },
    missing: {},
  })),
  missing: {},
};

const scope = (...round_numbers: number[]) => ({ games: [{ game_id: gameId, round_numbers }] });
const heatScope = (...round_numbers: number[]) => ({ ...scope(...round_numbers), round_count: round_numbers.length });
const at = (round: number, seconds: number) => new Date(Date.parse(`2030-01-01T${round}:00:00Z`) + seconds * 1000).toISOString();
const duelPlayer = (player_id: string, team_id: string, name: string, agent: string) =>
  ({ player_id, team_id, name, agent, missing: {} });
const duels: components["schemas"]["DuelStats"] = {
  rosters: [
    { game_id: gameId, team_id: "a", players: [duelPlayer("ana", "a", "Ana", "Jett")] },
    { game_id: gameId, team_id: "b", players: [duelPlayer("cy", "b", "Cy", "Omen")] },
  ],
  pairs: [{
    player_ids: ["ana", "cy"], fight_count: 2, wins_by_player: { ana: 1, cy: 1 }, counted_over: scope(12, 13), missing: {},
    fights: [
      { game_id: gameId, round_number: 12, at: at(12, 20), killer_id: "ana", victim_id: "cy" },
      { game_id: gameId, round_number: 13, at: at(13, 40), killer_id: "cy", victim_id: "ana" },
    ],
  }],
  counted_over: scope(12, 13),
  excluded_rounds: [],
  excluded_kills: [],
};
const buy = (round: number, team: string, loadout: number) =>
  ({ round_number: round, team_id: team, side: team === "a" ? "attack" : "defense", credits: 900, loadout_value: loadout, players: null, kind: "eco" as const, missing: {} });
const economy: components["schemas"]["Economy"] = {
  game_id: gameId,
  counted_over: "each team's total at the end of the buy phase, one entry per team per round",
  rule: { pistol_rounds: [1, 13], full_buy_from: 17500, half_buy_from: 10000, summary: "Invented rule summary." },
  kinds: ["pistol", "full buy", "half buy", "eco"],
  team_ids: ["a", "b"],
  buys: [buy(12, "a", 2100), buy(12, "b", 1900), buy(13, "a", 3900), buy(13, "b", 4000)],
  missing: {},
};
// Cy smoked A Site in round 12 and 13, and once more in round 13 from a place that was not recorded.
const smoke = (round: number, seconds: number, position: { x: number; y: number } | null): AbilityUse => ({
  game_id: gameId, round_number: round, at: at(round, seconds), seconds, seconds_after_buy_phase: seconds - 15,
  team_id: "b", player_id: "cy", agent: "Omen", ability_id: "dark-cover", side: round === 12 ? "defender" : "attacker",
  part: "before_plant", screen_deploy: false, cast_position: position, position_source: position ? "feed" : null,
  place: position ? "A Site" : null, place_status: position ? "named" : "no_position", missing: {},
});
const ref = (round_number: number) => ({ game_id: gameId, round_number });
function utility(side: "attacker" | "defender" | null, uses: AbilityUse[]): UtilityStats {
  const rounds = [...new Set(uses.map((use) => use.round_number))];
  const unplaced = uses.filter((use) => !use.cast_position);
  return {
    rule: { parts: ["before_plant", "after_plant"], plant_event: "player-completed-plantBomb", summary: "Invented rule." },
    place_rule: { radius: 1500, summary: "Invented place rule." },
    filters: { side, part: null, team_id: null, player_id: null, ability: null },
    counted_over: scope(12, 13),
    players: [{ team_id: "b", player_id: "cy", name: "Cy", agent: "Omen", rounds_without_inventory: [], missing: {} }],
    abilities: [{
      team_id: "b", player_id: "cy", agent: "Omen", ability_id: "dark-cover", uses, sides: [],
      overall: {
        rounds_played: [ref(12), ref(13)], rounds_used: rounds.map(ref), rounds_unknown: [], use_count: uses.length,
        parts: [], usual_time: null, uses_untimed: 0,
        places: [
          { place: "A Site", status: "named", use_count: uses.filter((use) => use.cast_position).length, rounds_used: rounds.map(ref) },
          ...unplaced.length ? [{ place: null, status: "no_position" as const, use_count: unplaced.length, rounds_used: [ref(13)] }] : [],
        ],
      },
    }],
    excluded_rounds: [], excluded_uses: [], excluded_use_rounds: [],
  };
}
const smokes = { attacker: [smoke(13, 40, { x: 6600, y: -6000 }), smoke(13, 55, null)], defender: [smoke(12, 20, { x: 6000, y: -6500 })] };

const layer = (unit: HeatLayer["unit"], cells: [number, number, number][]): HeatLayer => ({
  unit, total: cells.reduce((sum, [, , count]) => sum + count, 0), unplaced: 0,
  cells: cells.map(([cell_x, cell_y, count]) => ({ cell_x, cell_y, count })), counted_over: heatScope(12, 13), missing: {},
});
const layers = (cells: [number, number, number][]) =>
  ({ positions: layer("moments", cells), kills: layer("kills", []), deaths: layer("deaths", []) });
const heat = (filters: components["schemas"]["HeatStats"]["filters"]): components["schemas"]["HeatStats"] => ({
  game_ids: [gameId],
  map: "Ascent",
  rule: { unit: "moments", cell_size: 400, lead_seconds: 2, summary: "Invented rule." },
  filters,
  grid: { cell_size: 400, bounds: { min_x: -4000, max_x: 4000, min_y: -4000, max_y: 4000 }, missing: {} },
  counted_over: heatScope(12, 13),
  excluded_rounds: [],
  unassigned: 0,
  unassigned_by_kind: [],
  teams: [
    {
      team_id: "a", counted_over: heatScope(12, 13), missing: {}, ...layers([[0, 0, 9]]),
      players: [{ player_id: "ana", team_id: "a", name: "Ana", agent: "Jett", counted_over: heatScope(12, 13), missing: {}, ...layers([[0, 0, 9]]) }],
    },
    {
      team_id: "b", counted_over: heatScope(12, 13), missing: {}, ...layers([]),
      players: [{ player_id: "cy", team_id: "b", name: "Cy", agent: "Omen", counted_over: heatScope(12, 13), missing: {}, ...layers([]) }],
    },
  ],
});

// Where things are on the screen. jsdom lays nothing out, so the parts the camera measures are given a place.
const screenBoxes: [string, DOMRect][] = [
  [".map-board", new DOMRect(300, 100, 600, 600)],
  [".review-map", new DOMRect(280, 90, 700, 640)],
  [".review-body", new DOMRect(0, 80, 1440, 820)],
  [".economy-team", new DOMRect(1000, 400, 400, 280)],
  [".heat-mini-wrap", new DOMRect(1000, 520, 130, 150)],
  [".duels-grid td", new DOMRect(1100, 320, 90, 40)],
  [".review-roster-team", new DOMRect(1000, 200, 400, 200)],
];

beforeEach(() => {
  vi.mocked(useMapImage).mockImplementation(() => ({
    image: Object.assign(document.createElement("img"), { src: "/invented/ascent.png" }), status: "loaded",
  }));
  vi.stubGlobal("innerWidth", 1440);
  vi.stubGlobal("innerHeight", 900);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const found = screenBoxes.find(([selector]) => this.matches(selector));
    return found ? found[1] : new DOMRect(0, 0, 0, 0);
  });
});

afterEach(() => {
  cleanup();
  // A note left open is kept for its game while the page is open.
  keepSnapshotNote(ownCopy(gameId), null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const nothingSaved = () => Response.json({ detail: "No saved work here yet." }, { status: 404 });

type Region = { x_min: number; y_min: number; x_max: number; y_max: number };
const hasNoArea = (document: EvaluationDocument) => document.content.blocks.some((block) => {
  const region = block.kind === "snapshot" && block.view && "region" in block.view ? block.view.region as Region | null : null;
  return region !== null && (region.x_max <= region.x_min || region.y_max <= region.y_min);
});

/**
 * A pretend local service with the invented game, keeping the evaluation in memory. Like the real one it refuses a box
 * with no area. `answer` can make the next saves fail.
 */
function openReview(saved?: EvaluationDocument, game = detail) {
  const service = {
    saved, version: 1, saves: [] as EvaluationDocument[], duels, economy, answer: [] as (() => Response)[], asked: [] as string[],
    /** Another tab saves this evaluation. */
    saveElsewhere(document: EvaluationDocument) {
      service.saved = document;
      service.version += 1;
    },
    /** Runs when the next save arrives, before it is checked: another tab saving in between. */
    beforeSave: undefined as (() => void) | undefined,
    /** Reading the saved evaluation fails. */
    readFails: false,
    /** Holds back the answer to a request until the promise settles. */
    wait: undefined as ((url: string) => Promise<void> | undefined) | undefined,
    /** North's kills on the heat map, in place of none. */
    northKills: undefined as HeatLayer | undefined,
    /** North's players on the heat map, in place of Ana alone. */
    northPlayers: undefined as components["schemas"]["HeatPlayer"][] | undefined,
    /** The coach's saved drawings, or none. */
    drawings: undefined as object | undefined,
    utilityExcluded: [] as components["schemas"]["UtilityExcludedRound"][],
    /** Rounds the heat map left out. */
    heatLeftOut: [] as components["schemas"]["HeatExcludedRound"][],
    /** The timelines of rounds, in place of a round with no players and no events. */
    rounds: {} as Record<number, components["schemas"]["Timeline"]>,
  };
  const tag = () => `"v${service.version}"`;
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    service.asked.push(url);
    await service.wait?.(url);
    if (url === `/api${path}`) return Response.json(game);
    if (url === `/api/work${path}/questions`) return nothingSaved();
    if (url === "/api/work/my-team") return Response.json({ team_id: "a" });
    if (url === `/api/work${path}/drawings`) {
      return service.drawings ? Response.json(service.drawings, { headers: { ETag: '"d1"' } }) : nothingSaved();
    }
    if (url.startsWith(`/api${path}/rounds/`)) {
      const round = Number(url.split("/").at(-1));
      return Response.json(service.rounds[round] ?? { game_id: gameId, round_number: round, players: [], events: [], missing: {} });
    }
    if (url === `/api${path}/stats/duels`) return Response.json(service.duels);
    if (url.startsWith(`/api${path}/stats/utility`)) {
      const side = new URL(url, "http://localhost").searchParams.get("side") as "attacker" | "defender" | null;
      const part = new URL(url, "http://localhost").searchParams.get("part") as "before_plant" | "after_plant" | null;
      const answer = utility(side, side ? smokes[side] : [...smokes.defender, ...smokes.attacker]);
      return Response.json({ ...answer, excluded_rounds: service.utilityExcluded, filters: { ...answer.filters, part } });
    }
    if (url === `/api${path}/stats/economy`) return Response.json(service.economy);
    if (url.includes("/stats/heatmap")) {
      const asked = new URL(url, "http://localhost");
      const rounds = asked.searchParams.getAll("round").map(Number);
      const answer = heat({
        side: asked.searchParams.get("side") as "attacker" | "defender",
        part: asked.searchParams.get("part") as "before_plant" | "after_plant" | null, rounds: rounds.length ? rounds : null,
        team_id: null, player_ids: null, show: ["positions", "kills", "deaths"],
      });
      if (service.northKills) answer.teams[0].kills = service.northKills;
      if (service.northPlayers) answer.teams[0].players = service.northPlayers;
      // Games added to this one, and picked rounds: the invented layers are counted over them.
      const games = asked.searchParams.getAll("game_id");
      if (games.length) answer.game_ids = games;
      const over = rounds.length ? heatScope(...rounds) : games.length > 1 ? { ...heatScope(12, 13), round_count: 4 } : null;
      if (over) {
        for (const team of answer.teams) {
          for (const subject of [team, ...team.players]) {
            for (const kind of ["positions", "kills", "deaths"] as const) subject[kind] = { ...subject[kind]!, counted_over: over };
          }
        }
      }
      answer.excluded_rounds = service.heatLeftOut;
      return Response.json(answer);
    }
    if (url === evaluationPath && options?.method === "PUT") {
      const document = JSON.parse(String(options.body)) as EvaluationDocument;
      service.beforeSave?.();
      service.beforeSave = undefined;
      // A save made from an older version is refused, as by the local service.
      const headers = new Headers(options.headers);
      const ifMatch = headers.get("If-Match");
      const stale = ifMatch === null
        ? headers.get("If-None-Match") === "*" && service.saved !== undefined
        : ifMatch !== tag() || service.saved === undefined;
      if (stale) return Response.json({ detail: "The saved evaluation changed before this save." }, { status: 412 });
      const failure = service.answer.shift();
      if (failure) return failure();
      if (hasNoArea(document)) return Response.json({ detail: [{ msg: "A region needs a width and a height." }] }, { status: 422 });
      service.saves.push(document);
      service.saveElsewhere(document);
      return new Response(null, { status: 204, headers: { ETag: tag() } });
    }
    if (url === evaluationPath) {
      if (service.readFails) return new Response("Internal Server Error", { status: 500 });
      return service.saved ? Response.json(service.saved, { headers: { ETag: tag() } }) : nothingSaved();
    }
    throw new Error(`Unexpected URL: ${url}`);
  }));
  render(
    <MemoryRouter initialEntries={[`/library${path}`]}>
      <Room><Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes></Room>
    </MemoryRouter>,
  );
  return { service, user: userEvent.setup() };
}

/** What the person may do in the game: `role("view")` is someone's Can view, `role("edit")` their Can edit again. */
let setCanEdit: (canEdit: boolean) => void = () => {};
const role = (to: "view" | "edit") => act(() => setCanEdit(to === "edit"));
function Room({ children }: { children: ReactNode }) {
  const [canEdit, set] = useState(true);
  useEffect(() => {
    setCanEdit = set;
  }, []);
  return <RoomContext value={{ room: null, canEdit, setRoom: () => {} }}>{children}</RoomContext>;
}

const camera = () => screen.getByRole("button", { name: "Take a snapshot" });
const note = () => screen.getByRole("dialog", { name: /^(Map|Heatmap|Duels|Economy|Utility|Replay) - / });
const savedSnapshots = (service: { saved?: EvaluationDocument }) =>
  (service.saved?.content.blocks ?? []).filter((block): block is SnapshotBlock => block.kind === "snapshot");
const pointer = (clientX: number, clientY: number) => ({ pointerId: 1, button: 0, clientX, clientY });
const outlineLabel = () => document.querySelector(".snapshot-outline")?.getAttribute("data-label");

/** Points at a part while picking, and clicks it, as the mouse does. */
function clickPart(element: Element) {
  fireEvent.pointerMove(element, pointer(1, 1));
  fireEvent.pointerDown(element, pointer(1, 1));
  fireEvent.pointerUp(element, pointer(1, 1));
  fireEvent.click(element, pointer(1, 1));
}

/** Saves the note once the evaluation can take it, and waits for the service to have it. */
async function saveNote(user: ReturnType<typeof userEvent.setup>, service: { saved?: EvaluationDocument }, count: number) {
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(count));
  return savedSnapshots(service)[count - 1];
}

/** Opens a saved snapshot's place in the review from the Evaluation tab. */
async function openFromEvaluation(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  await user.click(await within(page).findByRole("button", { name: `Open in review: ${title}` }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Evaluation" })).not.toBeInTheDocument());
}

/** Drags a box on the map, from and to points on the screen, as the mouse does. */
function dragOnMap(from: [number, number], to: [number, number]) {
  const board = document.querySelector(".review-map .map-board")!;
  fireEvent.pointerDown(board, pointer(...from));
  fireEvent.pointerMove(document, pointer((from[0] + to[0]) / 2, (from[1] + to[1]) / 2));
  fireEvent.pointerMove(document, pointer(...to));
  fireEvent.pointerUp(document, pointer(...to));
  fireEvent.click(board, pointer(...to));
}

it("takes a box of the Replay's map by dragging, and saves it with a note to the evaluation", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  expect(screen.getByText(PICK_HINT)).toBeVisible();
  expect(document.body).toHaveClass("is-snapshot-picking");

  // A box over the lower left of the map: the left half and the bottom third of its 600 pixels.
  dragOnMap([300, 500], [600, 700]);
  const dialog = await waitFor(note);
  expect(document.body).not.toHaveClass("is-snapshot-picking");
  expect(within(dialog).getByText(/^Map - .+, round 12$/)).toBeVisible();
  // The buttons, in the prototype's order.
  const foot = within(dialog).getAllByRole("button").filter((button) => button.closest(".snapshot-note-foot"));
  expect(foot.map((button) => button.textContent)).toEqual(["Cancel", "Let little homie write it", "Save to Evaluation"]);

  // The note goes beside the box, never over it.
  const placed = dialog.style;
  expect(Number.parseFloat(placed.left)).toBeGreaterThanOrEqual(600);

  await user.type(within(dialog).getByRole("textbox", { name: "Note" }), "Invented note.");
  await waitFor(() => expect(foot[2]).not.toHaveAttribute("aria-disabled"));
  await user.click(foot[2]);
  expect(await screen.findByText("Saved to Evaluation")).toBeVisible();
  expect(camera()).toHaveFocus();
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  const [saved] = savedSnapshots(service);
  expect(saved.note).toBe("Invented note.");
  expect(saved.note_by_little_homie).toBe(false);
  expect(saved.view).toMatchObject({ kind: "replay_map", round_number: 12, seconds: 0, drawings: [] });
  // The box is kept in game units, and is the lower left of the map.
  const view = saved.view as Extract<SnapshotBlock["view"], { kind: "replay_map" }>;
  expect(view.region).not.toBeNull();
  expect(view.region!.x_max).toBeGreaterThan(view.region!.x_min);
  expect(view.region!.y_max).toBeGreaterThan(view.region!.y_min);
});

it("ends a drag let go over the hint, taking its box, so the next click takes nothing", async () => {
  const { user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  const board = document.querySelector(".review-map .map-board")!;
  const hint = screen.getByText(PICK_HINT);
  fireEvent.pointerDown(board, pointer(300, 500));
  fireEvent.pointerMove(document, pointer(600, 700));
  fireEvent.pointerUp(hint, pointer(600, 700));
  fireEvent.click(hint, pointer(600, 700));
  const dialog = await waitFor(note);
  expect(within(dialog).getByText(/^Map - .+, round 12$/)).toBeVisible();
  expect(document.querySelector(".snapshot-box")).not.toBeInTheDocument();
});

it("takes the whole map with a click on it, with no Whole map button", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  expect(screen.getByText("Click a part, or drag a box on the map")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Whole map" })).not.toBeInTheDocument();
  // A click is a drag that does not move.
  dragOnMap([500, 400], [500, 400]);
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Map - Whole map, round 12")).toBeVisible();
  // Round 12's barrier drop was not recorded: the clock says so, never 0:00.
  expect(within(dialog).getByText("Time left in the round unknown"))
    .toHaveAttribute("title", "The barrier drop was not recorded for this round.");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  expect(savedSnapshots(service)[0].view).toMatchObject({ kind: "replay_map", region: null });
});

it("takes the whole map from the keyboard", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  // The keyboard starts on the map, outlined.
  expect(screen.getByRole("dialog", { name: "Pick a part for a snapshot" })).toHaveFocus();
  expect(outlineLabel()).toBe(MAP_LABEL);
  await user.keyboard("{Enter}");
  const dialog = await waitFor(note);
  expect(within(dialog).getByRole("textbox", { name: "Note" })).toHaveFocus();
  expect(within(dialog).getByText("Map - Whole map, round 12")).toBeVisible();
  // Ctrl or Cmd with Enter saves.
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "Save to Evaluation" })).not.toHaveAttribute("aria-disabled"));
  await user.keyboard("{Control>}{Enter}{/Control}");
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  expect(savedSnapshots(service)[0].view).toMatchObject({ kind: "replay_map", region: null });
});

it("cancels with Escape while picking and while writing the note, and gives the focus back", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Escape}");
  expect(screen.queryByText(/Esc to cancel/)).not.toBeInTheDocument();
  expect(document.body).not.toHaveClass("is-snapshot-picking");
  expect(camera()).toHaveFocus();

  await user.click(camera());
  await user.keyboard("{Enter}");
  await waitFor(note);
  await user.type(within(note()).getByRole("textbox", { name: "Note" }), "Not kept");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(camera()).toHaveFocus();

  // The camera button stops picking too, and Cancel in the hint.
  await user.click(camera());
  await user.click(camera());
  expect(screen.queryByText(/Esc to cancel/)).not.toBeInTheDocument();
  await user.click(camera());
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText(/Esc to cancel/)).not.toBeInTheDocument();
  expect(service.saves).toEqual([]);
});

it("keeps a note being written when the coach goes Back, and opens it again on coming back to the game", async () => {
  const first = openReview();
  await first.user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await first.user.keyboard("{Enter}");
  await first.user.type(within(await waitFor(note)).getByRole("textbox", { name: "Note" }), "Rush A");
  // Back, as to the Library.
  cleanup();

  const { service, user } = openReview();
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Map - Whole map, round 12")).toBeVisible();
  expect(within(dialog).getByRole("textbox", { name: "Note" })).toHaveValue("Rush A");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  await waitFor(() => expect(savedSnapshots(service)).toEqual([expect.objectContaining({ note: "Rush A" })]));
  cleanup();

  // Saved, or cancelled, it is not kept.
  openReview();
  await screen.findByRole("button", { name: "Take a snapshot" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

/** Takes a snapshot of the whole map, writes "Rush A" and saves it, with the save held back until `release`. */
async function saveHeldBack() {
  const first = openReview();
  await first.user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await first.user.keyboard("{Enter}");
  await first.user.type(within(await waitFor(note)).getByRole("textbox", { name: "Note" }), "Rush A");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  first.service.wait = (url) => url === evaluationPath ? held : undefined;
  await first.user.click(saveButton());
  await waitFor(() => expect(first.service.asked.filter((url) => url === evaluationPath).length).toBeGreaterThan(1));
  return { first: first.service, release };
}

for (const outcome of ["saved", "failed"] as const) {
  it(`opens a note that was saving when the coach went Back as saving, and never saves it twice (${outcome})`, async () => {
    const { first, release } = await saveHeldBack();
    if (outcome === "failed") first.answer.push(() => Response.json({ detail: "The disk is full." }, { status: 507 }));
    // Back, as to the Library, and Forward again before the save is done.
    cleanup();
    const { service, user } = openReview();
    const dialog = await waitFor(note);
    expect(within(dialog).getByRole("textbox", { name: "Note" })).toHaveValue("Rush A");
    expect(within(dialog).getByRole("textbox", { name: "Note" })).toHaveAttribute("readonly");
    expect(within(dialog).getByRole("button", { name: "Saving..." })).toHaveAttribute("aria-disabled", "true");
    release();
    if (outcome === "saved") {
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(savedSnapshots(first)).toEqual([expect.objectContaining({ note: "Rush A" })]);
      expect(service.saves).toEqual([]);
      return;
    }
    // Not saved: its words are still there, to save again.
    await waitFor(() => expect(within(note()).getByText(/^Not saved/)).toBeVisible());
    expect(within(note()).getByRole("textbox", { name: "Note" })).toHaveValue("Rush A");
    expect(within(note()).getByRole("textbox", { name: "Note" })).not.toHaveAttribute("readonly");
    expect(first.saves).toEqual([]);
    await saveNote(user, service, 1);
  });
}

for (const outcome of ["saved", "refused"] as const) {
  it(`ends the save of a note that came back also while Can view has put it away (${outcome})`, async () => {
    const { first, release } = await saveHeldBack();
    if (outcome === "refused") {
      first.answer.push(() => Response.json({ detail: "Only people who can edit this game can save it." }, { status: 403 }));
    }
    cleanup();
    const { user } = openReview();
    await within(await waitFor(note)).findByRole("button", { name: "Saving..." });
    role("view");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    release();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    role("edit");
    if (outcome === "saved") {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(savedSnapshots(first)).toEqual([expect.objectContaining({ note: "Rush A" })]);
      return;
    }
    // Refused: the note has its words again, says why, and can be closed.
    await waitFor(() => expect(within(note()).getByText(/^Not saved/)).toBeVisible());
    expect(within(note()).getByRole("textbox", { name: "Note" })).toHaveValue("Rush A");
    expect(within(note()).getByRole("textbox", { name: "Note" })).not.toHaveAttribute("readonly");
    await user.click(within(note()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
}

it("keeps the words of a note whose save failed after the coach left the review", async () => {
  const { first, release } = await saveHeldBack();
  first.answer.push(() => Response.json({ detail: "The disk is full." }, { status: 507 }));
  cleanup();
  release();
  await waitFor(() => expect(first.asked.filter((url) => url === evaluationPath).length).toBeGreaterThan(1));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

  const { service, user } = openReview();
  const dialog = await waitFor(note);
  expect(within(dialog).getByRole("textbox", { name: "Note" })).toHaveValue("Rush A");
  expect(within(dialog).getByRole("textbox", { name: "Note" })).not.toHaveAttribute("readonly");
  await saveNote(user, service, 1);
});

it("opens a kept note with the review back at its snapshot's round, so the map beside it is what it is about", async () => {
  const first = openReview();
  await waitFor(() => roundButton());
  await pickRound(first.user, /^Round 13,/);
  await first.user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await first.user.keyboard("{Enter}");
  await first.user.type(within(await waitFor(note)).getByRole("textbox", { name: "Note" }), "Rush A");
  cleanup();

  openReview();
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Map - Whole map, round 13")).toBeVisible();
  await waitFor(() => expectRound(13));
  // The note keeps the keyboard.
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
});

it("takes a team's column in Economy with its camera, and puts the note beside it", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Stats" }));
  await user.click(await screen.findByRole("tab", { name: "Economy" }));
  const part = await screen.findByRole("button", { name: "Snapshot: Economy: North bought, round 12" });
  expect(part.querySelector("i svg")).not.toBeNull();
  await user.click(part);
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Economy - North bought, round 12")).toBeVisible();
  // The column is 1000 to 1400 across. The note sits on its left and does not reach it.
  const left = Number.parseFloat(dialog.style.left);
  const width = Number.parseFloat(dialog.style.width);
  expect(left + width).toBeLessThanOrEqual(1000);
  // The picture is drawn from the match data, as the column shows it.
  const block = await within(dialog).findByRole("region", { name: "North bought, round 12" });
  expect(within(block).getByRole("heading", { level: 4 })).toHaveTextContent("North bought");
  expect(within(dialog).getByText(/^Counted over: each team's total at the end of the buy phase/)).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(part).toHaveFocus();

  await user.click(part);
  await waitFor(() => expect(within(note()).getByRole("button", { name: "Save to Evaluation" })).not.toHaveAttribute("aria-disabled"));
  await user.click(within(note()).getByRole("button", { name: "Save to Evaluation" }));
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  expect(savedSnapshots(service)[0]).toMatchObject({
    title: "Economy - North bought, round 12", view: { kind: "economy_team", team_id: "a", round_number: 12 },
  });
});

it("takes a duels cell by clicking it while picking", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Stats" }));
  const cell = (await screen.findByRole("button", { name: /Ana against Cy/ })).closest("td")!;
  await user.click(camera());
  fireEvent.pointerMove(cell, pointer(1120, 330));
  expect(document.querySelector(".snapshot-outline")).toHaveAttribute("data-label", "Duels: Ana vs Cy");
  fireEvent.pointerDown(cell, pointer(1120, 330));
  fireEvent.pointerUp(cell, pointer(1120, 330));
  fireEvent.click(cell, pointer(1120, 330));
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Duels - Ana vs Cy")).toBeVisible();
  // The click was the camera's: the cell did not open its fights.
  expect(screen.queryByRole("region", { name: /Ana vs Cy/ })).not.toBeInTheDocument();
  expect(await within(dialog).findByText("1 - 1")).toBeVisible();
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "Save to Evaluation" })).not.toHaveAttribute("aria-disabled"));
  await user.click(within(dialog).getByRole("button", { name: "Save to Evaluation" }));
  await waitFor(() => expect(savedSnapshots(service)[0]?.view).toEqual({
    kind: "duel", row_player_id: "ana", col_player_id: "cy", moment: { round_number: 12, seconds: 0 },
  }));
});

it("takes a player's small map on the Heatmap with its camera", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Heatmap" }));
  await user.click(await screen.findByRole("button", { name: "Snapshot: Heatmap: Ana" }));
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Heatmap - Ana, positions on defense")).toBeVisible();
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "Save to Evaluation" })).not.toHaveAttribute("aria-disabled"));
  await user.click(within(dialog).getByRole("button", { name: "Save to Evaluation" }));
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  expect(savedSnapshots(service)[0].view).toEqual({
    kind: "heat_player",
    heatmap: { team_id: "a", player_id: "ana", side: "defender", part: null, kind: "positions", rounds: null, other_games: [] },
    moment: { round_number: 12, seconds: 0 },
  });
});

const savedWith = (...blocks: SnapshotBlock[]): EvaluationDocument => ({
  schema_version: 1, updated_at: "2030-01-02T12:00:00Z", status: "In progress",
  content: { title: "Invented title", blocks },
});
const snapshotBlock = (id: string, title: string, view: SnapshotBlock["view"]): SnapshotBlock =>
  ({ id, kind: "snapshot", title, note: "Invented note.", note_by_little_homie: false, view });

it("shows a saved snapshot as a block with its picture, and opens the review where it came from", async () => {
  const { user, service } = openReview(savedWith(
    snapshotBlock("s-eco", "Economy - South bought, round 13", { kind: "economy_team", team_id: "b", round_number: 13, moment: null }),
    snapshotBlock("s-map", "Map - Ascent, round 13, 0:30",
      { kind: "replay_map", round_number: 13, seconds: 30, region: null, drawings: [] }),
  ));
  // Invented: one player of North recorded at the start of round 13.
  service.rounds[13] = { game_id: gameId, round_number: 13, events: [], missing: {}, alive: [], star_uses: [], players: [{
    player_id: "ana", name: "Ana", agent: "Jett", team_id: "a", position: { x: 100, y: -2000 }, at: "2030-01-01T13:00:00Z",
    previous_event_at: null, alive: true, weapon: null, abilities: null, missing: {},
  }] };
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  const block = await within(page).findByRole("group", { name: "Snapshot, block 1 of 2" });
  expect(within(block).queryByRole("textbox", { name: "Snapshot title" })).not.toBeInTheDocument();
  expect(await within(block).findByRole("region", { name: "South bought, round 13" })).toBeInTheDocument();
  // In the Economy view's look, whose rules give the team's name its colour, as in the live block.
  expect(within(block).getByRole("region", { name: "South bought, round 13" }).closest(".economy-view")).not.toBeNull();
  expect(within(block).getByRole("textbox", { name: "Note" })).toHaveValue("Invented note.");

  await user.click(within(block).getByRole("button", { name: "Open in review: Economy - South bought, round 13" }));
  expect(screen.getByRole("tab", { name: "Stats" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: "Economy" })).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByRole("region", { name: "South bought, round 13", hidden: false })).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("region", { name: "Evaluation" })).not.toBeInTheDocument());
  expect(screen.getByRole("tab", { name: "Stats" })).toHaveFocus();

  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  const mapBlock = await within(screen.getByRole("region", { name: "Evaluation" }))
    .findByRole("group", { name: "Snapshot, block 2 of 2" });
  // The picture keeps its key under it, though the live replay keeps it in the settings pop-up. Nobody has died yet.
  expect(await within(mapBlock).findByText("Teal: North. Red: South.")).toBeVisible();
  await user.click(within(mapBlock).getByRole("button", { name: /^Open in review/ }));
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");
  await waitFor(() => expect(screen.getByRole("slider", { name: "Time in round" })).toHaveAttribute("aria-valuetext", "0:30 of 1:30"));
  expect(document.querySelector(".round-player-clock")).toHaveTextContent("0:30 / of 1:30");
});

it("opens a snapshot of a box on the whole map, whatever the zoom was", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query,
    addEventListener() {}, removeEventListener() {} }));
  const { user } = openReview(savedWith(snapshotBlock("s-box", "Map - B Site, round 13, 0:30",
    { kind: "replay_map", round_number: 13, seconds: 30, region: { x_min: 600, y_min: 300, x_max: 800, y_max: 500 }, drawings: [] })));
  const liveMap = () => document.querySelector(".review-map-stage .map-board")!;
  await user.click(await screen.findByRole("button", { name: "Zoom in" }));
  await waitFor(() => expect(liveMap().getAttribute("viewBox")).not.toBe("0 0 1024 1024"));
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  const block = await within(screen.getByRole("region", { name: "Evaluation" })).findByRole("group", { name: "Snapshot, block 1 of 1" });
  await user.click(within(block).getByRole("button", { name: /^Open in review/ }));
  await waitFor(() => expect(liveMap().getAttribute("viewBox")).toBe("0 0 1024 1024"));
});

it("explains in a map picture's key only the marks it shows, at its moment and in its box", async () => {
  const { user, service } = openReview(savedWith(
    snapshotBlock("s-whole", "Map - Ascent, round 13, 0:30",
      { kind: "replay_map", round_number: 13, seconds: 30, region: null, drawings: [] }),
    snapshotBlock("s-box", "Map - Corner, round 13, 0:30",
      { kind: "replay_map", round_number: 13, seconds: 30, region: { x_min: 0, y_min: 0, x_max: 128, y_max: 128 }, drawings: [] }),
  ));
  // Invented: Ana alive and Cy dead at the start of round 13, and a smoke Ana used at that moment, all mid-map.
  const sample = { at: "2030-01-01T13:00:00Z", previous_event_at: null, weapon: null, abilities: null, missing: {} };
  service.rounds[13] = { game_id: gameId, round_number: 13, missing: {}, alive: [], star_uses: [], players: [
    { ...sample, player_id: "ana", name: "Ana", agent: "Jett", team_id: "a", position: { x: 100, y: -2000 }, alive: true },
    { ...sample, player_id: "cy", name: "Cy", agent: "Omen", team_id: "b", position: { x: 300, y: -2200 }, alive: false },
  ], events: [{ at: "2030-01-01T13:00:29Z", kind: "cast", time_recorded: true, player_id: "ana", ability_id: "cloudburst",
    screen_deploy: false, charges_left: 0, cast_position: { x: 100, y: -2000 }, cast_direction: null,
    position_source: "supplement", missing: {} }] };
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  const whole = await within(page).findByRole("group", { name: "Snapshot, block 1 of 2" });
  expect(await within(whole).findByText("Teal: North. Red: South. X: death. Tags: where cast, not where landed.")).toBeVisible();
  // A box of an empty corner: no death, tag or player is in it.
  const corner = within(page).getByRole("group", { name: "Snapshot, block 2 of 2" });
  expect(await within(corner).findByText("Teal: North. Red: South.")).toBeVisible();
  expect(within(corner).queryByText(/estimated|moving/i)).not.toBeInTheDocument();
});

it("lets a panel picture wider than its room scroll sideways, from the keyboard too, and leaves a map picture as it is", async () => {
  // A phone-width page: the Economy chart is wider than the room its snapshot has.
  const wide = (element: Element) => element.classList.contains("snapshot-scroll");
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) { return wide(this) ? 900 : 0; });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return wide(this) ? 343 : 0; });
  const { user } = openReview(savedWith(
    snapshotBlock("s-chart", "Economy - North and South loadouts by round", { kind: "economy_chart", moment: null }),
    snapshotBlock("s-map", "Map - Ascent, round 13, 0:30",
      { kind: "replay_map", round_number: 13, seconds: 30, region: null, drawings: [] }),
  ));
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  const chart = await within(page).findByRole("group", { name: "Snapshot, block 1 of 2" });
  const scroll = within(chart).getByRole("region", { name: "Snapshot, scroll sideways to see all of it" });
  expect(scroll).toHaveAttribute("tabindex", "0");
  // The picture itself still takes no click or key: only the box around it scrolls.
  expect(scroll).not.toHaveAttribute("inert");
  expect(scroll.querySelector(".snapshot-picture")).toHaveAttribute("inert");
  scroll.focus();
  expect(scroll).toHaveFocus();
  const map = within(page).getByRole("group", { name: "Snapshot, block 2 of 2" });
  expect(map.querySelector(".snapshot-scroll")).toBeNull();
});

it("says what a snapshot can no longer draw, never an empty picture", async () => {
  const { user } = openReview(savedWith(
    snapshotBlock("s-gone", "Duels - Ana vs Zed", { kind: "duel", row_player_id: "ana", col_player_id: "zed", moment: null }),
    snapshotBlock("s-round", "Map - Ascent, round 40, 0:10",
      { kind: "replay_map", round_number: 40, seconds: 10, region: null, drawings: [] }),
  ));
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  expect(await within(page).findByText("These two players are not in this game's fights any more.")).toBeVisible();
  expect(within(page).getByText("Round 40 not recorded")).toBeVisible();
});

it("starts picking from an empty evaluation", async () => {
  const { user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  expect(await within(page).findByText("Nothing here yet")).toBeVisible();
  await user.click(within(within(page).getByRole("group", { name: "Add to the evaluation" })).getByRole("button", { name: "Snapshot" }));
  expect(await screen.findByText("Click a part, or drag a box on the map")).toBeVisible();
  await act(async () => {});
  await waitFor(() => expect(screen.queryByRole("region", { name: "Evaluation" })).not.toBeInTheDocument());
});

it("keeps snapshots in the tab on the hosted sample site", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const { service, user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(within(note()).getByRole("button", { name: "Save to Evaluation" })).not.toHaveAttribute("aria-disabled"));
  await user.click(within(note()).getByRole("button", { name: "Save to Evaluation" }));
  await user.click(await screen.findByRole("button", { name: "Open" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  expect(await within(page).findByRole("button", { name: "Open in review: Map - Whole map, round 12" })).toBeVisible();
  expect(within(page).getByText("Clears on reload")).toHaveClass("sr-only");
  expect(service.saves).toEqual([]);
});

const saveButton = () => within(note()).getByRole("button", { name: "Save to Evaluation" });
const roundBarAt = (round: number, clock: string) => {
  expectRound(round);
  expect(screen.getByRole("slider", { name: "Time in round" })).toHaveAttribute("aria-valuetext", expect.stringMatching(new RegExp(`^${clock}`)));
};

it("takes a straight drag as a box with an area, which the service takes", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  // Along the middle of the map, without moving up or down.
  dragOnMap([350, 400], [650, 400]);
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  expect(await screen.findByText("Saved to Evaluation")).toBeVisible();
  const view = savedSnapshots(service)[0].view as Extract<SnapshotBlock["view"], { kind: "replay_map" }>;
  expect(view.region!.x_max).toBeGreaterThan(view.region!.x_min);
  expect(view.region!.y_max).toBeGreaterThan(view.region!.y_min);
});

it("says Saved to Evaluation only once the save worked, and keeps the note and its text when it did not", async () => {
  const { service, user } = openReview();
  service.answer.push(() => new Response("Internal Server Error", { status: 500 }));
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.type(within(note()).getByRole("textbox", { name: "Note" }), "Invented note.");
  await user.click(saveButton());

  const problem = await within(note()).findByRole("alert");
  expect(problem).toHaveTextContent(/^Not saved(: .+|\. Try again\.)$/);
  expect(problem).not.toHaveTextContent(/\d{3}|error/i);
  expect(within(note()).getByRole("textbox", { name: "Note" })).toHaveValue("Invented note.");
  expect(screen.queryByText("Saved to Evaluation")).not.toBeInTheDocument();
  expect(service.saves).toEqual([]);

  // The service is back: the same note saves, and only now says so.
  await user.click(saveButton());
  expect(await screen.findByText("Saved to Evaluation")).toBeVisible();
  expect(screen.queryByRole("dialog", { name: /^Map - / })).not.toBeInTheDocument();
  expect(savedSnapshots(service).map((block) => block.note)).toEqual(["Invented note."]);
});

it("says the evaluation is too big when the service has no room for the snapshot", async () => {
  const { service, user } = openReview();
  service.answer.push(() => Response.json({ detail: "This is too big to keep on the sample site. Remove some drawings or snapshots." }, { status: 413 }));
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  expect(await within(note()).findByRole("alert")).toHaveTextContent(
    "Not saved: the evaluation is too big. Remove something from it.");
});

it("leaves a snapshot the service refuses out of the evaluation, so later saves still work", async () => {
  const { service, user } = openReview();
  service.answer.push(() => Response.json({ detail: [{ msg: "Invented refusal." }] }, { status: 422 }));
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  expect(await within(note()).findByRole("alert")).toHaveTextContent(
    "Not saved: the match service refused it");
  await user.keyboard("{Escape}");

  // The next snapshot saves, without the refused one.
  await user.click(screen.getByRole("tab", { name: "Stats" }));
  await user.click(await screen.findByRole("tab", { name: "Economy" }));
  await user.click(await screen.findByRole("button", { name: "Snapshot: Economy: North bought, round 12" }));
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  expect(await screen.findByText("Saved to Evaluation")).toBeVisible();
  expect(savedSnapshots(service).map((block) => block.view?.kind)).toEqual(["economy_team"]);
});

const otherTabsHeading: EvaluationBlock = { id: "h-other", kind: "heading", text: "Invented heading from another tab" };

it("keeps what another tab saved and still saves the snapshot after it, when the evaluation changed in between", async () => {
  const { service, user } = openReview();
  service.beforeSave = () => service.saveElsewhere({
    schema_version: 1, updated_at: "2030-01-02T12:00:00Z", status: "In progress",
    content: { title: "Invented title from another tab", blocks: [otherTabsHeading] },
  });
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.type(within(note()).getByRole("textbox", { name: "Note" }), "Invented note.");
  await user.click(saveButton());

  expect(await screen.findByText("Saved to Evaluation")).toBeVisible();
  // The refused save wrote nothing. The one that followed holds the other tab's work and the snapshot.
  expect(service.saves).toHaveLength(1);
  expect(service.saved!.status).toBe("In progress");
  expect(service.saved!.content.title).toBe("Invented title from another tab");
  expect(service.saved!.content.blocks.map((block) => block.kind)).toEqual(["heading", "snapshot"]);
  expect(savedSnapshots(service).map((block) => block.note)).toEqual(["Invented note."]);

  // The evaluation page shows both, and nothing is waiting to be saved.
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  expect(await within(page).findByDisplayValue("Invented heading from another tab")).toBeVisible();
  expect(within(page).getByRole("group", { name: "Snapshot, block 2 of 2" })).toBeVisible();
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(service.saves).toHaveLength(1);
});

it("does not say Saved to Evaluation, and keeps the note, when the evaluation changed and could not be read again", async () => {
  const { service, user } = openReview();
  service.beforeSave = () => {
    service.saveElsewhere(savedWith());
    service.readFails = true;
  };
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.type(within(note()).getByRole("textbox", { name: "Note" }), "Invented note.");
  await user.click(saveButton());

  const problem = await within(note()).findByRole("alert");
  expect(problem).toHaveTextContent(/^Not saved(: .+|\. Try again\.)$/);
  expect(within(note()).getByRole("textbox", { name: "Note" })).toHaveValue("Invented note.");
  expect(screen.queryByText("Saved to Evaluation")).not.toBeInTheDocument();
  expect(service.saves).toEqual([]);

  // The service can be read again: the same note saves on top of what the other tab saved.
  service.readFails = false;
  await user.click(saveButton());
  expect(await screen.findByText("Saved to Evaluation")).toBeVisible();
  expect(savedSnapshots(service).map((block) => block.note)).toEqual(["Invented note."]);
});

it("draws a saved snapshot from the game as it is on each visit, never from an earlier visit's answer", async () => {
  const first = openReview(savedWith(snapshotBlock("s-duel", "Duels - Ana vs Cy",
    { kind: "duel", row_player_id: "ana", col_player_id: "cy", moment: null })));
  await first.user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  expect(await within(screen.getByRole("region", { name: "Evaluation" })).findByText("1 - 1")).toBeVisible();
  cleanup();

  // The game is read again under the same ID, with one more fight, and the review is opened again in the same tab.
  const again = openReview(first.service.saved);
  again.service.duels = {
    ...duels,
    pairs: [{
      ...duels.pairs[0], fight_count: 3, wins_by_player: { ana: 2, cy: 1 },
      fights: [...duels.pairs[0].fights, { game_id: gameId, round_number: 13, at: at(13, 60), killer_id: "ana", victim_id: "cy" }],
    }],
  };
  await again.user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  expect(await within(screen.getByRole("region", { name: "Evaluation" })).findByText("2 - 1")).toBeVisible();
});

it("finds a saved duel's players after the coach's team has changed, and opens it in the review", async () => {
  // Saved with Cy's team down the side. North is the coach's team now, so Ana is down the side and Cy across the top.
  const { user } = openReview(savedWith(
    snapshotBlock("s-duel", "Duels - Cy vs Ana", { kind: "duel", row_player_id: "cy", col_player_id: "ana", moment: null }),
    snapshotBlock("s-fights", "Map - Ascent, Cy vs Ana fights", {
      kind: "stats_map", stats: "duels", pair: { row_player_id: "cy", col_player_id: "ana" }, moment: null, region: null, drawings: [],
    }),
  ));
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  expect(await within(page).findByText("1 - 1")).toBeVisible();
  await waitFor(() => expect(page.querySelector(".map-board")).toBeInTheDocument());
  expect(within(page).queryByText(/not in (this game's|the) fights/)).not.toBeInTheDocument();
  for (const title of ["Duels - Cy vs Ana", "Map - Ascent, Cy vs Ana fights"]) {
    await openFromEvaluation(user, title);
    expect(await screen.findByRole("region", { name: /^Ana vs Cy/ })).toBeVisible();
  }
});

it("says why a fights map snapshot could not load a round, as the other pictures do", async () => {
  const { user } = openReview(savedWith(snapshotBlock("s-fights", "Map - Ascent, Ana vs Cy fights", {
    kind: "stats_map", stats: "duels", pair: { row_player_id: "ana", col_player_id: "cy" }, moment: null, region: null,
    drawings: [],
  })));
  const answer = vi.mocked(fetch).getMockImplementation()!;
  let down = true;
  vi.mocked(fetch).mockImplementation(async (url, options) => down && String(url).endsWith("/rounds/13")
    ? Response.json({ detail: "Round not found." }, { status: 404 })
    : answer(url, options));
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const block = await within(screen.getByRole("region", { name: "Evaluation" }))
    .findByRole("group", { name: "Snapshot, block 1 of 1" });
  expect(await within(block).findByRole("alert")).toHaveTextContent("Could not load round 13. Round not found.");
  // Try again is beside the picture, which is only looked at, so it can be clicked, and it loads the round.
  down = false;
  const again = within(block).getByRole("button", { name: "Try again" });
  expect(again.closest("[inert]")).toBeNull();
  await user.click(again);
  await waitFor(() => expect(within(block).queryByRole("alert")).not.toBeInTheDocument());
  expect(within(block).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
});

it("stops a snapshot picture's requests when the review is left, so none keeps trying on the hosted site", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const { user } = openReview();
  const camera = await screen.findByRole("button", { name: "Take a snapshot" });
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith("/rounds/12"))).toBe(true));
  // From here a round's answer never comes, as from a service still waking, until its request is stopped.
  const waiting: AbortSignal[] = [];
  const answer = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (url, options) => {
    if (!String(url).includes("/rounds/")) return answer(url, options);
    const signal = options!.signal!;
    waiting.push(signal);
    return new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  });
  // The note's picture asks for the round.
  await user.click(camera);
  await user.keyboard("{Enter}");
  await waitFor(note);
  await waitFor(() => expect(waiting).not.toHaveLength(0));
  expect(waiting.some((signal) => signal.aborted)).toBe(false);

  // Leaving the review, as for the Library.
  cleanup();
  expect(waiting.every((signal) => signal.aborted)).toBe(true);
});

it("takes the Utility map with its filters and the round bar, and opens the review there again", async () => {
  const { service, user } = openReview();
  await waitFor(() => roundButton());
  await pickRound(user, /^Round 13,/);
  fireEvent.change(screen.getByRole("slider", { name: "Time in round" }), { target: { value: 30 } });
  await user.click(screen.getByRole("tab", { name: "Utility" }));
  await user.click(within(await screen.findByRole("group", { name: "Side" })).getByRole("button", { name: "Attack" }));
  await user.click(camera());
  await user.keyboard("{Enter}");
  const dialog = await waitFor(note);
  expect(within(dialog).getByText(/^Map - Whole map, Cy's /)).toBeVisible();
  // One of the two uses on attack was recorded without a position, and the picture says so.
  expect(await within(dialog).findByText("1 use with no recorded position is not on the map.")).toBeVisible();
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  expect(savedSnapshots(service)[0].view).toMatchObject({
    kind: "utility_map", region: null, moment: { round_number: 13, seconds: 30 },
    utility: { side: "attacker", team_id: "b", player_id: "cy", ability_id: "dark-cover" },
  });

  // Elsewhere in the review: the other side, and round 12 from its start.
  await user.click(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Defense" }));
  await pickRound(user, /^Round 12,/);
  await user.click(screen.getByRole("tab", { name: "Replay" }));

  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  const block = await within(screen.getByRole("region", { name: "Evaluation" })).findByRole("group", { name: "Snapshot, block 1 of 1" });
  expect(await within(block).findByText("1 use with no recorded position is not on the map.")).toBeVisible();
  await user.click(within(block).getByRole("button", { name: /^Open in review/ }));
  expect(screen.getByRole("tab", { name: "Utility" })).toHaveAttribute("aria-selected", "true");
  expect(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Attack" })).toHaveAttribute("aria-pressed", "true");
  roundBarAt(13, "0:30");
});

it("says where a Utility snapshot's uses were not recorded, never a bare map", async () => {
  const { user } = openReview(savedWith(snapshotBlock("s-utility", "Map - Ascent, Cy's Dark Cover", {
    kind: "utility_map", region: null, drawings: [], moment: null,
    // Picked on the place kept for uses with no position: none of them can be drawn.
    utility: { side: "attacker", part: null, team_id: "b", player_id: "cy", agent: "Omen", ability_id: "dark-cover", place: "no_position:" },
  })));
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  expect(await within(page).findByText("Where this use was made was not recorded.")).toBeVisible();
});

it("takes a box of the main Heatmap with its filters and the round bar, crops the picture to it, and opens it again", async () => {
  const { service, user } = openReview();
  await waitFor(() => roundButton());
  await pickRound(user, /^Round 13,/);
  await user.click(screen.getByRole("tab", { name: "Heatmap" }));
  await user.click(within(await screen.findByRole("group", { name: "Side" })).getByRole("button", { name: "Defense" }));
  await user.click(camera());
  // The upper right quarter of the map.
  dragOnMap([600, 100], [900, 400]);
  const dialog = await waitFor(note);
  expect(within(dialog).getByText(/^Map - .+, where North were on defense$/)).toBeVisible();
  // The picture is the box, at the box's own shape.
  await waitFor(() => expect(dialog.querySelector(".snapshot-picture svg[viewBox]")).not.toBeNull());
  const viewBox = dialog.querySelector(".snapshot-picture svg[viewBox]")!.getAttribute("viewBox")!.split(" ").map(Number);
  expect(viewBox[0]).toBeGreaterThan(0);
  expect(viewBox[2]).toBeCloseTo(viewBox[3]);
  expect(viewBox[2]).toBeLessThan(1024);
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  expect(savedSnapshots(service)[0].view).toMatchObject({
    kind: "heat_map", moment: { round_number: 13, seconds: 0 },
    heatmap: { team_id: "a", player_id: null, side: "defender", kind: "positions", rounds: null },
  });

  await user.click(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Attack" }));
  await pickRound(user, /^Round 12,/);
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  const block = await within(screen.getByRole("region", { name: "Evaluation" })).findByRole("group", { name: "Snapshot, block 1 of 1" });
  await waitFor(() => expect(block.querySelector(".snapshot-picture svg[viewBox]")?.getAttribute("viewBox")).toBe(viewBox.join(" ")));
  await user.click(within(block).getByRole("button", { name: /^Open in review/ }));
  expect(screen.getByRole("tab", { name: "Heatmap" })).toHaveAttribute("aria-selected", "true");
  expect(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Defense" })).toHaveAttribute("aria-pressed", "true");
  roundBarAt(13, "0:00");
});

it("says what a player's heat map snapshot was counted over", async () => {
  const { user } = openReview(savedWith(snapshotBlock("s-ana", "Heatmap - Ana, positions on attack", {
    kind: "heat_player", moment: { round_number: 13, seconds: 0 },
    heatmap: { team_id: "a", player_id: "ana", side: "attacker", part: null, kind: "positions", rounds: null, other_games: [] },
  })));
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  expect(await within(page).findByText(/^9 moments over 2 rounds/)).toBeVisible();

  // Open in review puts the round bar back too.
  await user.click(within(page).getByRole("button", { name: /^Open in review/ }));
  expect(screen.getByRole("tab", { name: "Heatmap" })).toHaveAttribute("aria-selected", "true");
  roundBarAt(13, "0:00");
});

it("says when some of a saved heat map's kills had no recorded position, as the live map does", async () => {
  const { service, user } = openReview(savedWith(snapshotBlock("s-kills", "Map - Ascent, North's kills on attack", {
    kind: "heat_map", region: null, drawings: [], moment: null,
    heatmap: { team_id: "a", player_id: null, side: "attacker", part: null, kind: "kills", rounds: null, other_games: [] },
  })));
  // Three kills placed on the map, and a fourth with no recorded position.
  service.northKills = { ...layer("kills", [[0, 0, 2], [1, 0, 1]]), unplaced: 1 };
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = screen.getByRole("region", { name: "Evaluation" });
  expect(await within(page).findByText("1 more kill on attack over 2 rounds had no recorded position, so it is not drawn."))
    .toBeVisible();
});

it("shows a snapshot saved before the camera kept its view with its note, and no picture", async () => {
  const { service, user } = openReview(savedWith(snapshotBlock("s-earlier", "Invented earlier snapshot", null)));
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const block = await within(screen.getByRole("region", { name: "Evaluation" })).findByRole("group", { name: "Snapshot, block 1 of 1" });
  expect(within(block).getByText("Picture not kept")).toBeVisible();
  expect(within(block).getByRole("textbox", { name: "Note" })).toHaveValue("Invented note.");
  expect(within(block).queryByRole("button", { name: /^Open in review/ })).not.toBeInTheDocument();
  // Editing its note saves it as it is, still with no picture.
  await user.type(within(block).getByRole("textbox", { name: "Note" }), " More.");
  await waitFor(() => expect(savedSnapshots(service)[0]).toMatchObject({ note: "Invented note. More.", view: null }));
});

it("keeps a status another tab chose when a snapshot is saved over a new evaluation", async () => {
  const { service, user } = openReview();
  // Another tab opens the new evaluation and chooses Not started before this tab's snapshot arrives.
  service.beforeSave = () => service.saveElsewhere({ ...savedWith(), status: "Not started" });
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  expect(await screen.findByText("Saved to Evaluation")).toBeVisible();
  expect(savedSnapshots(service)).toHaveLength(1);
  expect(service.saved!.status).toBe("Not started");
});

it("saves the Utility filters of the map on screen while the next answer is counted", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Utility" }));
  // South, the team shown, started on defense, so the tab opens there.
  await screen.findByText(/^Each mark is where Cy stood/);
  expect(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Defense" }))
    .toHaveAttribute("aria-pressed", "true");
  // The answer for attack is held back, so the map still shows the uses on defense.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  service.wait = (url) => url.includes("stats/utility") && url.includes("side=attacker") ? held : undefined;
  await user.click(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Attack" }));
  await user.click(camera());
  await user.keyboard("{Enter}");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  expect(savedSnapshots(service)[0].view).toMatchObject({ kind: "utility_map", utility: { side: "defender" } });
  release();
});

it("saves the Heatmap filters of the picture on screen while the next answer is counted", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Heatmap" }));
  const foot = (await screen.findByText("Less")).closest("[data-snapshot-part]")!;
  await screen.findByRole("button", { name: /^Ana, / });
  // The answer for attack is held back, so the panel still shows defense.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  service.wait = (url) => url.includes("stats/heatmap") && url.includes("side=attacker") ? held : undefined;
  const filters = within(screen.getByRole("complementary", { name: "Heatmap filters" }));
  await user.click(filters.getByRole("button", { name: "Attack" }));
  await user.click(camera());
  clickPart(foot);
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Heatmap - key and notes, where North were on defense")).toBeVisible();
  const view = await saveNote(user, service, 1);
  expect(view.view).toMatchObject({ kind: "heat_notes", heatmap: { side: "defender" } });
  release();
});

it("opens an Economy snapshot at the moment it was taken", async () => {
  const { service, user } = openReview();
  await waitFor(() => roundButton());
  await pickRound(user, /^Round 13,/);
  fireEvent.change(screen.getByRole("slider", { name: "Time in round" }), { target: { value: 30 } });
  await user.click(screen.getByRole("tab", { name: "Stats" }));
  await user.click(await screen.findByRole("tab", { name: "Economy" }));
  await user.click(await screen.findByRole("button", { name: "Snapshot: Economy: North bought, round 13" }));
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  expect(savedSnapshots(service)[0].view).toMatchObject({
    kind: "economy_team", round_number: 13, moment: { round_number: 13, seconds: 30 },
  });

  await pickRound(user, "Round 12");
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  const block = await within(screen.getByRole("region", { name: "Evaluation" })).findByRole("group", { name: "Snapshot, block 1 of 1" });
  await user.click(within(block).getByRole("button", { name: /^Open in review/ }));
  roundBarAt(13, "0:30");
});

it("moves the note when the window changes size, so it never covers what was picked", async () => {
  const { user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  const dialog = await waitFor(note);
  // The whole map, 300 to 900 across: the note is on its right.
  expect(Number.parseFloat(dialog.style.left)).toBeGreaterThanOrEqual(900);

  // The window is widened and the map moves right, to 500 to 1100 across.
  const board = screenBoxes.find(([selector]) => selector === ".map-board")!;
  const before = board[1];
  board[1] = new DOMRect(500, 100, 600, 600);
  try {
    act(() => { window.dispatchEvent(new Event("resize")); });
    const left = Number.parseFloat(dialog.style.left);
    const right = left + Number.parseFloat(dialog.style.width);
    expect(right <= 500 || left >= 1100).toBe(true);
  } finally {
    board[1] = before;
  }
});

it("puts the camera and the pencil beside little homie's Ask button, on every tab with a map", async () => {
  const { user } = openReview();
  for (const tab of ["Replay", "Utility", "Heatmap"]) {
    await user.click(await screen.findByRole("tab", { name: tab }));
    const dock = camera().parentElement!;
    // The camera, the pencil, then Ask, as the prototype puts both on little homie's left.
    expect([...dock.children]).toEqual([
      camera(), screen.getByRole("button", { name: "Highlight something to ask about" }),
      screen.getByRole("button", { name: "Ask little homie" }),
    ]);
    expect(screen.getAllByRole("button", { name: "Take a snapshot" })).toHaveLength(1);
  }
});

const heatSnapshot = (heatmap: Partial<components["schemas"]["HeatChoice"]>) => snapshotBlock("s-heat", "Map - Ascent, invented", {
  kind: "heat_map", region: null, drawings: [], moment: null,
  heatmap: { team_id: "a", player_id: null, side: "attacker", part: null, kind: "positions", rounds: null, other_games: [], ...heatmap },
});

async function evaluationPage(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  return screen.getByRole("region", { name: "Evaluation" });
}

it("says what a saved heat map was counted over, as the Heatmap tab's key does", async () => {
  const { user } = openReview(savedWith(heatSnapshot({})));
  const page = await evaluationPage(user);
  expect(await within(page).findByText("9 moments on attack over 2 rounds")).toBeVisible();
  // A thin picture says so in plain words under it, with no badge over the picture (D-035).
  expect(within(page).getByText(
    "Too few to read much into: needs 5 rounds and 30 moments",
  )).toBeVisible();
  expect(within(page).queryByText("Too few to read much into")).not.toBeInTheDocument();
});

it("says a heat map of picked rounds was counted over the picked rounds, never the whole game", async () => {
  const { user } = openReview(savedWith(heatSnapshot({ rounds: [13], part: "before_plant" })));
  expect(await within(await evaluationPage(user)).findByText("9 moments on attack before the plant over 1 picked round"))
    .toBeVisible();
});

it("says a heat map with games added was counted over those games", async () => {
  const { user } = openReview(savedWith(heatSnapshot({ other_games: ["invented-other-game"] })));
  expect(await within(await evaluationPage(user)).findByText("9 moments on attack over 4 rounds of these games")).toBeVisible();
});

it("says what an empty heat layer was counted over, never a bare none", async () => {
  const { user } = openReview(savedWith(heatSnapshot({ kind: "kills" })));
  const page = await evaluationPage(user);
  expect(await within(page).findByText("North have no kills on attack over 2 rounds.")).toBeVisible();
  expect(within(page).queryByText("None.")).not.toBeInTheDocument();
});

it("says which rounds a heat map snapshot left out, as the Heatmap tab does", async () => {
  const { service, user } = openReview(savedWith(heatSnapshot({})));
  service.heatLeftOut = [{ game_id: gameId, round_number: 13, team_id: null, reason: "times_unusable" }];
  const page = await evaluationPage(user);
  expect(await within(page).findByText("Left out: round 13 (some event times were missing or out of order).")).toBeVisible();
});

it("says which side and part a Utility snapshot's uses were counted over", async () => {
  const { user } = openReview(savedWith(snapshotBlock("s-utility", "Map - Ascent, Cy's Dark Cover", {
    kind: "utility_map", region: null, drawings: [], moment: null,
    utility: { side: "attacker", part: "before_plant", team_id: "b", player_id: "cy", agent: "Omen", ability_id: "dark-cover", place: null },
  })));
  const page = await evaluationPage(user);
  expect(await within(page).findByText("Cy used it before the plant in 1 of 2 attack rounds.")).toBeVisible();
});

it("draws a Utility snapshot saved with both sides on the team's first side, and never asks for both", async () => {
  const { service, user } = openReview(savedWith(snapshotBlock("s-utility", "Map - Ascent, Cy's Dark Cover", {
    kind: "utility_map", region: null, drawings: [], moment: null,
    utility: { side: null, part: null, team_id: "b", player_id: "cy", agent: "Omen", ability_id: "dark-cover", place: null },
  })));
  const page = await evaluationPage(user);
  // South started on defense, and the invented service has one smoke on defense.
  expect(await within(page).findByText("Cy used it in 1 of 2 defense rounds.")).toBeVisible();
  const asked = service.asked.filter((url) => url.includes("/stats/utility"));
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((url) => url.includes("side=defender"))).toBe(true);
});

it.each([
  [false, "The saved place isn't in the defense records."],
  [true, "Some rounds have no recorded side. We can't confirm the saved place on defense."],
] as const)("keeps an older snapshot on the first side even when the place is missing (unknown sides: %s)", async (unknown, message) => {
  // South played defense first. The extra smoke without a position is on attack only.
  const title = "Map - Ascent, Cy's Dark Cover";
  const { user, service } = openReview(savedWith(snapshotBlock("s-utility", title, {
    kind: "utility_map", region: null, drawings: [], moment: null,
    utility: { side: null, part: null, team_id: "b", player_id: "cy", agent: "Omen", ability_id: "dark-cover", place: "no_position:" },
  })));
  if (unknown) service.utilityExcluded = [{ game_id: gameId, round_number: 12, team_id: "b", reason: "no_side" }];
  const page = await evaluationPage(user);
  expect(await within(page).findByText(message)).toBeVisible();
  expect(page.querySelector(".utility-mark")).toBeNull();
  await user.click(within(page).getByRole("button", { name: `Open in review: ${title}` }));
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.getByRole("button", { name: "Defense" })).toHaveAttribute("aria-pressed", "true");
  expect(service.asked.some(url => url.includes("/stats/utility") && url.includes("side=attacker"))).toBe(false);
  await user.click(screen.getByRole("button", { name: "Attack" }));
  const place = await screen.findByRole("button", { name: /^Place unknown/ });
  expect(place).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Attack" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("region", { name: "Utility map" }).querySelector(".utility-mark")).toBeNull();
});

it("hides Ask while picking, so the side panel under it can be picked, and brings it back as it was", async () => {
  const { user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Stats" }));
  const cell = (await screen.findByRole("button", { name: /Ana against Cy/ })).closest("td")!;
  await user.click(screen.getByRole("button", { name: "Ask little homie" }));
  await user.type(screen.getByRole("textbox", { name: "Ask a question" }), "Invented question");
  const ask = document.getElementById("review-ask-panel")!;
  expect(ask).toBeVisible();

  await user.click(camera());
  expect(ask).not.toBeVisible();
  expect(cell.closest("[inert]")).toBeNull();
  fireEvent.pointerDown(cell, pointer(1120, 330));
  fireEvent.pointerUp(cell, pointer(1120, 330));
  fireEvent.click(cell, pointer(1120, 330));
  await waitFor(note);
  expect(ask).not.toBeVisible();
  await user.keyboard("{Escape}");
  // Back as it was, with what the coach was typing.
  expect(ask).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Ask a question" })).toHaveValue("Invented question");
});

it("says why the map can't be taken, and keeps picking", async () => {
  const { user } = openReview(undefined, { ...detail, rounds: [] });
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  expect(await screen.findByText("No round of this game is on record, so the map has nothing to show in a snapshot.")).toBeVisible();
  expect(screen.queryByRole("dialog", { name: /^Map - / })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
});

it("can't be cancelled while it is saving, and says it is saving", async () => {
  const { service, user } = openReview();
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  service.wait = (url) => url === evaluationPath ? held : undefined;
  await user.click(saveButton());
  const cancel = within(note()).getByRole("button", { name: "Cancel" });
  expect(cancel).toHaveAttribute("aria-disabled", "true");
  expect(within(note()).getByRole("button", { name: "Close" })).toHaveAttribute("aria-disabled", "true");
  await user.click(cancel);
  await user.keyboard("{Escape}");
  expect(note()).toBeInTheDocument();
  expect(within(note()).getByRole("button", { name: "Saving..." })).toBeVisible();
  release();
  expect(await screen.findByText("Saved to Evaluation")).toBeVisible();
  expect(savedSnapshots(service)).toHaveLength(1);
});

it("goes through the map and every part with Tab while picking, and takes the one outlined with Enter", async () => {
  const { user } = openReview();
  await screen.findByRole("list", { name: "North players" });
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  const picker = screen.getByRole("dialog", { name: "Pick a part for a snapshot" });
  expect(picker).toHaveAccessibleDescription(`${MAP_LABEL}. Tab and Shift Tab go through the map and the parts, Enter saves the one outlined.`);
  expect(outlineLabel()).toBe(MAP_LABEL);
  await user.tab();
  expect(outlineLabel()).toBe("Replay: North players");
  expect(picker).toHaveFocus();
  await user.tab();
  expect(outlineLabel()).toBe("Replay: South players");
  await user.tab();
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  expect(document.querySelector(".snapshot-outline")).not.toHaveClass("is-on");
  await user.tab();
  expect(outlineLabel()).toBe(MAP_LABEL);
  await user.tab({ shift: true });
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(outlineLabel()).toBe("Replay: South players");
  await user.keyboard("{Enter}");
  expect(within(await waitFor(note)).getByText("Replay - South, round 12")).toBeVisible();
});

it("says which part is outlined to a screen reader each time Tab moves the outline, the map first", async () => {
  const { user } = openReview();
  await screen.findByRole("list", { name: "North players" });
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  const picker = screen.getByRole("dialog", { name: "Pick a part for a snapshot" });
  const announcer = picker.querySelector(".snapshot-announce")!;
  expect(announcer).toHaveAttribute("aria-live", "polite");
  expect(announcer).toHaveAttribute("aria-atomic", "true");
  await waitFor(() => expect(announcer).toHaveTextContent(`Outlined: ${MAP_LABEL}`));
  await user.tab();
  expect(announcer).toHaveTextContent("Outlined: Replay: North players");
  await user.tab();
  expect(announcer).toHaveTextContent("Outlined: Replay: South players");
  // On Cancel nothing is outlined; the button says its own name.
  await user.tab();
  expect(announcer).toBeEmptyDOMElement();
  await user.tab();
  expect(announcer).toHaveTextContent(`Outlined: ${MAP_LABEL}`);
  // Pointing with the mouse moves the outline without talking over the screen reader.
  fireEvent.pointerMove(screen.getByRole("list", { name: "South players" }), pointer(1100, 300));
  expect(announcer).toHaveTextContent(`Outlined: ${MAP_LABEL}`);
});

it("keeps the keyboard inside the picker and inside the note", async () => {
  const { user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  for (let step = 0; step < 6; step++) {
    await user.tab();
    expect(screen.getByRole("dialog", { name: "Pick a part for a snapshot" }).contains(document.activeElement)).toBe(true);
  }

  await user.tab({ shift: true });
  while (outlineLabel() !== MAP_LABEL) await user.tab();
  await user.keyboard("{Enter}");
  const dialog = await waitFor(note);
  expect(dialog).toHaveAttribute("aria-modal", "true");
  const text = within(dialog).getByRole("textbox", { name: "Note" });
  expect(text).toHaveFocus();
  for (let step = 0; step < 8; step++) {
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
  }
  await user.tab({ shift: true });
  expect(dialog.contains(document.activeElement)).toBe(true);
});

it("outlines the map's square while picking and names it above the top-left corner, as on the board", async () => {
  const { user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  // jsdom does no layout: the map's board is 700 by 600 at (300, 120), so its square is 600 a side, centred.
  const board = document.querySelector(".review-map .map-board")!;
  vi.spyOn(board, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 120, 700, 600));
  fireEvent.pointerMove(board, pointer(500, 400));
  const outline = document.querySelector<HTMLElement>(".snapshot-outline")!;
  expect(outline).toHaveAttribute("data-label", "Map: click for all of it, or drag a box");
  expect(outline.style).toMatchObject({ left: "350px", top: "120px", width: "600px", height: "600px" });
  expect(outline).not.toHaveClass("is-inside");
  // Near the top of the window the name moves inside the outline, so it is never cut off.
  vi.spyOn(board, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 10, 700, 600));
  fireEvent.pointerMove(board, pointer(500, 400));
  expect(outline).toHaveClass("is-inside");
});

it("says a snapshot with more drawing than one can keep is too big, before it is sent", async () => {
  const { service, user } = openReview();
  // Invented drawings: one long pen line, more than a snapshot keeps.
  const points = Array.from({ length: 12_000 }, (_, index) => ({ x: index, y: -index }));
  const drawings = { schema_version: 2, updated_at: "2030-01-02T12:00:00Z", content: [{ id: "pen", kind: "Pen", colour: "Red", size: "Thin", points }] };
  service.drawings = drawings;
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  expect(await within(note()).findByRole("alert")).toHaveTextContent(
    /^Not saved: too much drawing\./);
  expect(service.saves).toEqual([]);
});

it("says the same of a snapshot with more drawings than one can keep, however small they are", async () => {
  const { service, user } = openReview();
  const points = [{ x: 0, y: 0 }, { x: 9, y: 9 }];
  const content = Array.from({ length: 501 }, (_, index) => ({ id: `pen-${index}`, kind: "Pen", colour: "Red", size: "Thin", points }));
  service.drawings = { schema_version: 2, updated_at: "2030-01-02T12:00:00Z", content };
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  await user.keyboard("{Enter}");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  expect(await within(note()).findByRole("alert")).toHaveTextContent(
    /^Not saved: too much drawing\./);
  expect(service.saves).toEqual([]);
});

// Invented round 12 with Ana and Cy in place, and Ana killing Cy 4 seconds in.
const placedSample = (player_id: string, team_id: string, name: string, agent: string, x: number) => ({
  player_id, team_id, name, agent, at: at(12, 0), previous_event_at: null, position: { x, y: 200 }, alive: true,
  weapon: null, abilities: [], missing: {},
});
const roundWithKill: components["schemas"]["Timeline"] = {
  game_id: gameId, round_number: 12, missing: {}, alive: [], star_uses: [],
  players: [placedSample("ana", "a", "Ana", "Jett", -2000), placedSample("cy", "b", "Cy", "Omen", 2000)],
  roster: [duelPlayer("ana", "a", "Ana", "Jett"), duelPlayer("cy", "b", "Cy", "Omen")],
  events: [{ kind: "kill", time_recorded: true, at: at(12, 4), killer_id: "ana", victim_id: "cy" }],
};

it("takes the Economy map with its kills, not the Replay's players, and opens the review there again", async () => {
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  await user.click(await screen.findByRole("tab", { name: "Stats" }));
  await user.click(await screen.findByRole("tab", { name: "Economy" }));
  await within(screen.getByRole("region", { name: "Stats map" })).findByRole("img", { name: "0:04: Ana killed Cy" });
  await user.click(camera());
  await user.keyboard("{Enter}");
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Map - Whole map, kills in round 12")).toBeVisible();
  // The picture is the Stats map, drawn again from the round: the kill line, and no player of the Replay.
  expect(await within(dialog).findByRole("img", { name: "0:04: Ana killed Cy" })).toBeInTheDocument();
  expect(within(dialog).getByText("0:04")).toBeInTheDocument();
  expect(dialog.querySelector(".snapshot-picture .map-player")).toBeNull();
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  expect(savedSnapshots(service)[0].view).toEqual({
    kind: "stats_map", stats: "economy", pair: null, moment: { round_number: 12, seconds: 0 }, region: null, drawings: [],
  });

  // Elsewhere in the review: round 13 on the Replay.
  await pickRound(user, "Round 13");
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  const block = await within(screen.getByRole("region", { name: "Evaluation" })).findByRole("group", { name: "Snapshot, block 1 of 1" });
  expect(await within(block).findByRole("img", { name: "0:04: Ana killed Cy" })).toBeInTheDocument();
  await user.click(within(block).getByRole("button", { name: /^Open in review/ }));
  expect(screen.getByRole("tab", { name: "Stats" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: "Economy" })).toHaveAttribute("aria-selected", "true");
  roundBarAt(12, "0:00");
});

it("takes a box of the Duels map with the open cell's fights, and opens that cell again", async () => {
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  await user.click(await screen.findByRole("tab", { name: "Stats" }));
  // An Economy map's picture drawn first on this visit does not stand in for the fights the Duels picture needs.
  await user.click(await screen.findByRole("tab", { name: "Economy" }));
  await user.click(camera());
  await user.keyboard("{Enter}");
  await within(await waitFor(note)).findByRole("img", { name: "0:04: Ana killed Cy" });
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("tab", { name: "Duels" }));
  await user.click(await screen.findByRole("button", { name: /Ana against Cy/ }));
  await within(screen.getByRole("region", { name: "Stats map" })).findByRole("img", { name: "Round 12: Ana killed Cy" });
  await user.click(camera());
  dragOnMap([300, 300], [700, 600]);
  const dialog = await waitFor(note);
  expect(within(dialog).getByText(/^Map - .+, Ana vs Cy fights$/)).toBeVisible();
  expect(await within(dialog).findByRole("img", { name: "Round 12: Ana killed Cy" })).toBeInTheDocument();
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  await user.click(saveButton());
  await waitFor(() => expect(savedSnapshots(service)).toHaveLength(1));
  const view = savedSnapshots(service)[0].view as Extract<SnapshotBlock["view"], { kind: "stats_map" }>;
  expect(view).toMatchObject({
    kind: "stats_map", stats: "duels", pair: { row_player_id: "ana", col_player_id: "cy" }, drawings: [],
    moment: { round_number: 12, seconds: 0 },
  });
  expect(view.region).not.toBeNull();
  expect(await screen.findByText("Saved to Evaluation")).toBeVisible();

  // Elsewhere: the Economy view, with no cell open.
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  const block = await within(screen.getByRole("region", { name: "Evaluation" })).findByRole("group", { name: "Snapshot, block 1 of 1" });
  await user.click(within(block).getByRole("button", { name: /^Open in review/ }));
  expect(screen.getByRole("tab", { name: "Duels" })).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByRole("region", { name: /Ana vs Cy/ })).toBeInTheDocument();
});

it("says why the Duels map can't be taken while no cell is open", async () => {
  const { user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Stats" }));
  await screen.findByRole("button", { name: /Ana against Cy/ });
  await user.click(camera());
  await user.keyboard("{Enter}");
  expect(await screen.findByText("Point at or open a cell in the Duels table first, so the map has fights to show.")).toBeVisible();
  expect(screen.queryByRole("dialog", { name: /^Map - / })).not.toBeInTheDocument();
});

const moment12 = { round_number: 12, seconds: 0 };

it("takes the Utility panel's choice and its places whole, and opens the Utility tab there again", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Utility" }));
  const players = await screen.findByRole("group", { name: "Players" });
  const places = (await screen.findByRole("heading", { name: "Where" })).closest("[data-snapshot-part]")!;
  await user.click(camera());
  fireEvent.pointerMove(players, pointer(1100, 200));
  expect(outlineLabel()).toBe("Utility: team, player and ability");
  fireEvent.pointerMove(places, pointer(1100, 500));
  expect(outlineLabel()).toBe("Utility: places and uses");

  clickPart(players);
  let dialog = await waitFor(note);
  expect(within(dialog).getByText("Utility - Cy's abilities on defense")).toBeVisible();
  // The picture is the panel's own choice, drawn again from the ability uses.
  expect(await within(dialog).findByRole("button", { name: "Cy, Omen" })).toHaveAttribute("aria-pressed", "true");
  const utility = {
    side: "defender", part: null, team_id: "b", player_id: "cy", agent: "Omen", ability_id: "dark-cover", place: null,
  };
  expect((await saveNote(user, service, 1)).view).toEqual({ kind: "utility_choice", utility, moment: moment12 });

  await user.click(camera());
  clickPart(places);
  dialog = await waitFor(note);
  expect(within(dialog).getByText("Utility - Cy's Dark Cover on defense, by place")).toBeVisible();
  expect(await within(dialog).findByRole("button", { name: /^A Site: / })).toBeInTheDocument();
  expect((await saveNote(user, service, 2)).view).toEqual({ kind: "utility_places", utility, moment: moment12 });

  await user.click(screen.getByRole("tab", { name: "Replay" }));
  await openFromEvaluation(user, "Utility - Cy's Dark Cover on defense, by place");
  expect(screen.getByRole("tab", { name: "Utility" })).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByRole("button", { name: "Cy, Omen" })).toHaveAttribute("aria-pressed", "true");
});

it("takes the whole Duels table, outlining only the smallest part under the pointer", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Stats" }));
  const cell = (await screen.findByRole("button", { name: /Ana against Cy/ })).closest("td")!;
  const sub = screen.getByText(/^Fights won - lost, \d+ rounds?$/);
  await user.click(camera());
  fireEvent.pointerMove(cell, pointer(1120, 330));
  expect(outlineLabel()).toBe("Duels: Ana vs Cy");
  fireEvent.pointerMove(sub, pointer(1100, 280));
  expect(outlineLabel()).toBe("Duels: the whole table");

  clickPart(sub);
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Duels - North vs South, all players")).toBeVisible();
  // The picture is the table, drawn again from the fights, with no cell open.
  expect(await within(dialog).findByRole("button", { name: /^1 - 1, Ana against Cy/ })).toBeInTheDocument();
  expect(within(dialog).queryByText("Watch")).not.toBeInTheDocument();
  expect((await saveNote(user, service, 1)).view).toEqual({ kind: "duels_table", moment: moment12 });

  await user.click(screen.getByRole("tab", { name: "Economy" }));
  await openFromEvaluation(user, "Duels - North vs South, all players");
  expect(screen.getByRole("tab", { name: "Duels" })).toHaveAttribute("aria-selected", "true");
});

const loadout = (player_id: string, name: string, agent: string): components["schemas"]["PlayerLoadout"] => ({
  player_id, name, agent, guns: ["Vandal"], abilities: null, armor: 50, credits: 900, loadout_value: 3700,
  ultimate_points: 4, ultimate_points_needed: 8, ultimate_ready: false,
  missing: { abilities: "Invented: not recorded." },
});

it("takes the whole Economy chart and one player's loadout, and opens the Economy view there again", async () => {
  const { service, user } = openReview();
  service.economy = {
    ...economy,
    buys: economy.buys!.map((item) => item.round_number === 12 && item.team_id === "a"
      ? { ...item, players: [loadout("ana", "Ana", "Jett"), loadout("bo", "Bo", "Sova")] } : item),
  };
  await user.click(await screen.findByRole("tab", { name: "Stats" }));
  await user.click(await screen.findByRole("tab", { name: "Economy" }));
  const chart = await screen.findByRole("group", { name: "Choose a round on the chart" });
  const row = (await screen.findByText("Ana")).closest("tr")!;
  const team = screen.getByRole("region", { name: "North bought, round 12" });
  await user.click(camera());
  fireEvent.pointerMove(row, pointer(1100, 600));
  expect(outlineLabel()).toBe("Economy: Ana's loadout, round 12");
  fireEvent.pointerMove(team.querySelector(".economy-team-head")!, pointer(1100, 450));
  expect(outlineLabel()).toBe("Economy: North bought, round 12");
  fireEvent.pointerMove(chart, pointer(1100, 200));
  expect(outlineLabel()).toBe("Economy: the whole chart");

  clickPart(chart);
  let dialog = await waitFor(note);
  expect(within(dialog).getByText("Economy - North and South loadouts by round")).toBeVisible();
  const drawn = await within(dialog).findByRole("group", { name: "Choose a round on the chart" });
  expect(within(drawn).getByRole("button", { name: /^Round 12\./ })).toHaveAttribute("aria-pressed", "true");
  // The picture says what the chart was counted over, on the page as the Economy view does.
  const counted = within(dialog).getByText(/^Counted over: each team's total at the end of the buy phase/);
  expect(counted.closest(".sr-only")).toBeNull();
  expect((await saveNote(user, service, 1)).view).toEqual({ kind: "economy_chart", moment: moment12 });

  await user.click(camera());
  clickPart(row);
  dialog = await waitFor(note);
  expect(within(dialog).getByText("Economy - Ana's loadout, round 12")).toBeVisible();
  const table = await within(dialog).findByRole("table", { name: "North bought at barrier drop, round 12" });
  expect(within(table).getByText("Ana")).toBeInTheDocument();
  expect(within(table).queryByText("Bo")).not.toBeInTheDocument();
  expect((await saveNote(user, service, 2)).view).toEqual({
    kind: "economy_player", team_id: "a", player_id: "ana", round_number: 12, moment: moment12,
  });

  await user.click(screen.getByRole("tab", { name: "Duels" }));
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  await openFromEvaluation(user, "Economy - Ana's loadout, round 12");
  expect(screen.getByRole("tab", { name: "Economy" })).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByRole("region", { name: "North bought, round 12" })).toBeInTheDocument();
});

it("says what each player was counted over when some players have no record of the layer", async () => {
  const { service, user } = openReview();
  // Invented: Bo's positions were not recorded.
  const ana = heat({ side: "defender", part: null, rounds: null, team_id: null, player_ids: null, show: ["positions"] })
    .teams[0].players[0];
  service.northPlayers = [ana, { ...ana, player_id: "bo", name: "Bo", agent: "Sova", positions: null,
    missing: { positions: "Invented: no positions for this player." } }];
  await user.click(await screen.findByRole("tab", { name: "Heatmap" }));
  const each = (await screen.findByRole("heading", { name: "Each player" })).closest("[data-snapshot-part]")!;
  await user.click(camera());
  clickPart(each.querySelector(".heat-each-head")!);
  const dialog = await waitFor(note);
  await within(dialog).findByRole("button", { name: /^Ana, / });
  const counted = dialog.querySelector(".snapshot-counted-over")!;
  expect([...counted.querySelectorAll("p")].map((line) => line.textContent)).toEqual([
    "Each player's positions on defense, counted over each player's own rounds:",
    "Ana: over 2 rounds.",
    "Bo: not recorded.",
  ]);
});

it("takes the Heatmap's Each player list and its key and notes, and opens the Heatmap there again", async () => {
  const { service, user } = openReview();
  await user.click(await screen.findByRole("tab", { name: "Heatmap" }));
  const each = (await screen.findByRole("heading", { name: "Each player" })).closest("[data-snapshot-part]")!;
  const mini = await screen.findByRole("button", { name: /^Ana, / });
  const foot = (await screen.findByText("Less")).closest("[data-snapshot-part]")!;
  await user.click(camera());
  fireEvent.pointerMove(mini, pointer(1050, 560));
  expect(outlineLabel()).toBe("Heatmap: Ana");
  fireEvent.pointerMove(each, pointer(1050, 500));
  expect(outlineLabel()).toBe("Heatmap: each player");
  // The notes are inside the map, and are a part of their own.
  fireEvent.pointerMove(foot, pointer(600, 720));
  expect(outlineLabel()).toBe("Heatmap: key and notes");

  clickPart(each.querySelector(".heat-each-head")!);
  let dialog = await waitFor(note);
  expect(within(dialog).getByText("Heatmap - each North player, positions on defense")).toBeVisible();
  expect(await within(dialog).findByRole("button", { name: /^Ana, / })).toBeInTheDocument();
  expect(within(dialog).getByText("Each player's positions on defense, over 2 rounds.")).toBeVisible();
  const heatmap = { team_id: "a", player_id: null, side: "defender", part: null, kind: "positions", rounds: null, other_games: [] };
  expect((await saveNote(user, service, 1)).view).toEqual({ kind: "heat_players", heatmap, moment: moment12 });

  await user.click(camera());
  clickPart(foot);
  dialog = await waitFor(note);
  expect(within(dialog).getByText("Heatmap - key and notes, where North were on defense")).toBeVisible();
  expect(await within(dialog).findByText("More")).toBeInTheDocument();
  expect(within(dialog).getByText(/^Positions are known only when something happened/)).toBeInTheDocument();
  expect((await saveNote(user, service, 2)).view).toEqual({ kind: "heat_notes", heatmap, moment: moment12 });

  await user.click(screen.getByRole("tab", { name: "Replay" }));
  await openFromEvaluation(user, "Heatmap - key and notes, where North were on defense");
  expect(screen.getByRole("tab", { name: "Heatmap" })).toHaveAttribute("aria-selected", "true");
});

it("takes a team of the round roster straight from the camera on its heading, as on the board", async () => {
  const { service, user } = openReview();
  service.rounds[13] = { ...roundWithKill, round_number: 13 };
  await waitFor(() => roundButton());
  await pickRound(user, /^Round 13,/);
  await within((await screen.findByRole("list", { name: "North players" })).closest("section")!).findByText("Ana");
  await user.click(screen.getByRole("button", { name: "Snapshot: North players" }));
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Replay - North, round 13")).toBeVisible();
  expect(within(dialog).getByText("Buy phase: 0:10 left")).toBeVisible();
  expect((await saveNote(user, service, 1)).view).toEqual({ kind: "round_team", team_id: "a", round_number: 13, seconds: 0 });
});

/** Takes a snapshot of North in the round roster once it is drawn, and writes in its note. */
async function writeOnNorth(user: ReturnType<typeof userEvent.setup>, words: string) {
  await within((await screen.findByRole("list", { name: "North players" })).closest("section")!).findByText("Ana");
  await user.click(screen.getByRole("button", { name: "Snapshot: North players" }));
  const field = within(await waitFor(note)).getByRole("textbox", { name: "Note" });
  if (words) await user.type(field, words);
  return field;
}

/** The note on screen is North's, with these words, and has the keyboard. */
function expectNorthNote(words: string) {
  const dialog = note();
  expect(within(dialog).getByText("Replay - North, round 12")).toBeVisible();
  expect(within(dialog).getByRole("textbox", { name: "Note" })).toHaveValue(words);
  expect(within(dialog).getByRole("textbox", { name: "Note" })).toHaveFocus();
}

it("keeps a note with words when another camera is used, and gives the note the keyboard back", async () => {
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  const field = await writeOnNorth(user, "Hold A");
  await user.click(screen.getByRole("button", { name: "Snapshot: South players" }));
  expectNorthNote("Hold A");
  // The camera in the bar starts no picking either.
  await user.click(camera());
  expect(screen.queryByText(/Esc to cancel/)).not.toBeInTheDocument();
  expectNorthNote("Hold A");

  // An empty note gives way to the new snapshot.
  await user.clear(field);
  await user.click(screen.getByRole("button", { name: "Snapshot: South players" }));
  expect(within(note()).getByText("Replay - South, round 12")).toBeVisible();
  expect(service.saves).toEqual([]);
});

it("keeps a note that is saving when another camera is used", async () => {
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  await writeOnNorth(user, "Hold A");
  await waitFor(() => expect(saveButton()).not.toHaveAttribute("aria-disabled"));
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  service.wait = (url) => url === evaluationPath ? held : undefined;
  await user.click(saveButton());
  await within(note()).findByRole("button", { name: "Saving..." });
  await user.click(screen.getByRole("button", { name: "Snapshot: South players" }));
  expectNorthNote("Hold A");
  release();
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(savedSnapshots(service)).toEqual([expect.objectContaining({ title: "Replay - North, round 12", note: "Hold A" })]);
});

it("leaves a note with words open when Escape closes a pop-up opened over it", async () => {
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  await writeOnNorth(user, "Hold A");
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Settings" })).toHaveFocus());
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
  expect(within(note()).getByRole("textbox", { name: "Note" })).toHaveValue("Hold A");
  // Its own Escape still closes it.
  await user.click(within(note()).getByRole("textbox", { name: "Note" }));
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it.each([
  ["Settings", "Settings", "Settings"],
  ["Rounds", /pick a round$/, "Rounds"],
  ["Marker", "Marker", "Markers"],
])("keeps the keyboard in %s's pop-up over a note, and Escape closes one at a time", async (_, name, label) => {
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  await writeOnNorth(user, "Hold A");
  await waitFor(() => expect(screen.getByRole("button", { name })).toBeEnabled());
  await user.click(screen.getByRole("button", { name }));
  const pop = screen.getByRole("dialog", { name: label });
  await waitFor(() => expect(pop).toHaveFocus());
  await user.tab();
  expect(note()).not.toContainElement(document.activeElement as HTMLElement);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: label })).not.toBeInTheDocument();
  expect(within(note()).getByRole("textbox", { name: "Note" })).toHaveValue("Hold A");
  // The note is on top now: the next Escape closes it.
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("lets a pop-up over a note close first on Escape, also with the keyboard in the note", async () => {
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  const field = await writeOnNorth(user, "Hold A");
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Settings" })).toHaveFocus());
  act(() => field.focus());
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
  expect(within(note()).getByRole("textbox", { name: "Note" })).toHaveValue("Hold A");
});

it("closes only the map's text box on Escape in it, and keeps a note open beside it", async () => {
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  await writeOnNorth(user, "Hold A");
  const tools = within(screen.getByRole("toolbar", { name: "Drawing tools" }));
  await waitFor(() => expect(tools.getByRole("button", { name: "Text" })).toBeEnabled());
  await user.click(tools.getByRole("button", { name: "Text" }));
  const surface = screen.getByRole("group", { name: "Drawing area" });
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 10, 400, 400));
  const at = { pointerId: 1, button: 0, clientX: 125, clientY: 100 };
  fireEvent.pointerDown(surface, at);
  fireEvent.pointerUp(surface, at);
  await user.type(screen.getByRole("textbox", { name: "Map text" }), "Hold B");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("textbox", { name: "Map text" })).not.toBeInTheDocument();
  expect(within(note()).getByRole("textbox", { name: "Note" })).toHaveValue("Hold A");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("keeps a note that came back when another camera is used", async () => {
  const first = openReview();
  first.service.rounds[12] = roundWithKill;
  await writeOnNorth(first.user, "Rush A");
  // Back, as to the Library, and to the game again.
  cleanup();
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  await waitFor(note);
  await within((await screen.findByRole("list", { name: "South players" })).closest("section")!).findByText("Cy");
  await user.click(screen.getByRole("button", { name: "Snapshot: South players" }));
  expectNorthNote("Rush A");
  await user.click(within(note()).getByRole("button", { name: "Cancel" }));
});

it("keeps a note put away by Can view when the pencil is used, and opens it again with its words for Can edit", async () => {
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  await writeOnNorth(user, "Do not push B");
  role("view");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Highlight something to ask about" }));
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Highlight something to ask about" })).toHaveFocus());
  await user.keyboard("{Escape}");
  role("edit");
  expectNorthNote("Do not push B");

  // Can edit again while a question is being written: the note waits for the question box, then has the keyboard.
  role("view");
  await user.click(screen.getByRole("button", { name: "Highlight something to ask about" }));
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Highlight something to ask about" })).toHaveFocus());
  await user.keyboard("{Enter}");
  const question = await screen.findByRole("textbox", { name: "Your question" });
  role("edit");
  expect(screen.queryByRole("textbox", { name: "Note" })).not.toBeInTheDocument();
  await waitFor(() => expect(question).toHaveFocus());
  await user.keyboard("{Escape}");
  await waitFor(() => expectNorthNote("Do not push B"));
});

it("opens a note that came back and was emptied empty again after Can view and Can edit", async () => {
  const first = openReview();
  first.service.rounds[12] = roundWithKill;
  await writeOnNorth(first.user, "Do not push B");
  // Back, as to the Library, and to the game again.
  cleanup();
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  await user.clear(within(await waitFor(note)).getByRole("textbox", { name: "Note" }));
  role("view");
  role("edit");
  expect(within(await waitFor(note)).getByRole("textbox", { name: "Note" })).toHaveValue("");
});

it("shows Evaluation or Ask when its tab is picked while a note is open, and keeps the note with its words", async () => {
  const { service, user } = openReview();
  service.rounds[12] = roundWithKill;
  await writeOnNorth(user, "Hold A");
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  expect(await screen.findByRole("region", { name: "Evaluation" })).toBeVisible();
  expect(within(note()).getByRole("textbox", { name: "Note" })).toHaveValue("Hold A");
  await user.click(screen.getByRole("tab", { name: "Ask little homie" }));
  expect(await screen.findByPlaceholderText("Ask about this game")).toBeVisible();
  expect(screen.queryByRole("region", { name: "Evaluation" })).not.toBeInTheDocument();
  expect(within(note()).getByRole("textbox", { name: "Note" })).toHaveValue("Hold A");
});

it("draws Astra's placement count at the saved team snapshot's moment", async () => {
  const { user, service } = openReview(savedWith(
    snapshotBlock("stars", "Replay - North, round 13", { kind: "round_team", team_id: "a", round_number: 13, seconds: 5 }),
  ));
  service.rounds[13] = {
    game_id: gameId, round_number: 13, events: [], missing: {}, alive: [],
    players: [{ ...placedSample("ana", "a", "Ana", "Astra", 100), at: at(13, 0),
      abilities: [{ id: "stars", charges: 1, missing: {} }] }],
    star_uses: [3, 4].map(placed => ({
      player_id: "ana", at: at(13, placed + 2), placed, gravity_well: 1, nova_pulse: 0, nebula_or_dissipate: 0,
      counted_over: "the uses the match data recorded for this player from the round's start to this moment", missing: {},
    })),
  };
  const page = await evaluationPage(user);
  expect(await within(page).findByText("3 placed")).toBeVisible();
  expect(within(page).queryByText("4 placed")).not.toBeInTheDocument();
});

it("shows what the in-game clock showed under a saved snapshot's title, from the round's record", async () => {
  const replayMap = (seconds: number) => ({ kind: "replay_map" as const, round_number: 13, seconds, region: null, drawings: [] });
  const { user } = openReview(savedWith(
    snapshotBlock("s-round", "Replay - North, round 13", { kind: "round_team", team_id: "a", round_number: 13, seconds: 30.4 }),
    snapshotBlock("s-plant", "Map - Whole map, round 13", replayMap(60)),
    // Saved before the clock, with the moment in its title: it still opens, and shows the clock too.
    snapshotBlock("s-old", "Map - Ascent, round 13, 1:25", replayMap(85)),
    snapshotBlock("s-twelve", "Map - Whole map, round 12", { ...replayMap(5), round_number: 12 }),
    snapshotBlock("s-eco", "Economy - South bought, round 13", {
      kind: "economy_team", team_id: "b", round_number: 13, moment: { round_number: 13, seconds: 60 },
    }),
  ));
  const page = await evaluationPage(user);
  const block = (index: number) => within(page).getByRole("group", { name: `Snapshot, block ${index} of 5` });
  const clock = (index: number) => block(index).querySelector(".snapshot-clock");
  expect(await within(block(1)).findByText("1:20 left in the round")).toBeVisible();
  expect(within(block(2)).getByText("Spike planted: 0:35 of 0:45 left")).toBeVisible();
  expect(within(block(3)).getByText("Map - Ascent, round 13, 1:25")).toBeVisible();
  expect(clock(3)).toHaveTextContent("Spike defused");
  expect(clock(4)).toHaveTextContent("Time left in the round unknown");
  // A snapshot that draws no moment has no clock, though it keeps where the round bar was.
  expect(clock(5)).toBeNull();
});

it("takes a team of the Replay's round roster at its moment, and opens the Replay there again", async () => {
  const { service, user } = openReview();
  service.rounds[13] = { ...roundWithKill, round_number: 13 };
  await waitFor(() => roundButton());
  await pickRound(user, /^Round 13,/);
  const north = (await screen.findByRole("list", { name: "North players" })).closest("section")!;
  await within(north).findByText("Ana");
  await user.click(camera());
  fireEvent.pointerMove(north, pointer(1100, 250));
  expect(outlineLabel()).toBe("Replay: North players");
  clickPart(north);
  const dialog = await waitFor(note);
  expect(within(dialog).getByText("Replay - North, round 13")).toBeVisible();
  const drawn = await within(dialog).findByRole("list", { name: "North players" });
  expect(within(drawn).getByText("Ana")).toBeInTheDocument();
  expect(within(dialog).queryByText("Cy")).not.toBeInTheDocument();
  expect((await saveNote(user, service, 1)).view).toEqual({ kind: "round_team", team_id: "a", round_number: 13, seconds: 0 });

  await pickRound(user, /^Round 12,/);
  await user.click(screen.getByRole("tab", { name: "Stats" }));
  await openFromEvaluation(user, "Replay - North, round 13");
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");
  roundBarAt(13, "0:00");
});

it("says in words what a panel snapshot can no longer draw", async () => {
  const heatmap = { team_id: "a", player_id: "zed", side: "attacker" as const, part: null, kind: "positions" as const, rounds: null, other_games: [] };
  const { user } = openReview(savedWith(
    snapshotBlock("s-player", "Economy - Zed's loadout, round 13",
      { kind: "economy_player", team_id: "a", player_id: "zed", round_number: 13, moment: null }),
    snapshotBlock("s-team", "Replay - North, round 40, 0:10", { kind: "round_team", team_id: "a", round_number: 40, seconds: 10 }),
    snapshotBlock("s-notes", "Heatmap - key and notes, where Zed was on attack", { kind: "heat_notes", heatmap, moment: null }),
    snapshotBlock("s-places", "Utility - Zed's Dark Cover, by place", {
      kind: "utility_places", moment: null,
      utility: { side: null, part: null, team_id: "b", player_id: "zed", agent: "Omen", ability_id: "dark-cover", place: null },
    }),
  ));
  const page = await evaluationPage(user);
  expect(await within(page).findByText("Loadout not recorded")).toBeVisible();
  expect(within(page).getByText("Round 40 not recorded")).toBeVisible();
  expect(await within(page).findByText("Player not recorded")).toBeVisible();
  expect(await within(page).findByText("Ability no longer recorded")).toBeVisible();
});

type Written = components["schemas"]["SnapshotNote"];
const homieText = "Sentinels were recorded in B Site in 3 of 4 rounds.";

/** The note alone, on a pretend little homie whose answer the test gives when it wants to. */
function openNote({ canWrite = true } = {}) {
  const asked: { signal: AbortSignal; answer: (note: Written) => Promise<void>; fail: (error: Error) => Promise<void> }[] = [];
  const save = vi.fn();
  const write = vi.fn((signal: AbortSignal) => new Promise<Written>((resolve, reject) => {
    asked.push({ signal, answer: (note) => act(async () => resolve(note)), fail: (error) => act(async () => reject(error)) });
  }));
  function Holder() {
    const [open, setOpen] = useState(true);
    return open ? (
      <SnapshotNote title="Map - B Site" picture={null} pick={() => new DOMRect(0, 0, 10, 10)} prefer="right"
        bounds={() => new DOMRect(0, 0, 1440, 900)} canSave problem={null} saving={false} failure={null}
        save={save} cancel={() => setOpen(false)} write={canWrite ? write : undefined} />
    ) : null;
  }
  render(<Holder />);
  return { asked, save, write, user: userEvent.setup() };
}

const homieButton = () => screen.getByRole("button", { name: /little homie/i });
const noteBox = () => screen.getByRole("textbox", { name: "Note" });

it("shows little homie's button off, and says why, where little homie can't write", async () => {
  const { user, write } = openNote({ canWrite: false });
  expect(homieButton()).toHaveAttribute("aria-disabled", "true");
  expect(homieButton()).toHaveAccessibleDescription(LITTLE_HOMIE_LATER);
  await user.click(homieButton());
  expect(write).not.toHaveBeenCalled();
  expect(noteBox()).toHaveValue("");
});

it("puts little homie's note in the box, where the coach can edit it, and saves it as little homie's", async () => {
  const { asked, save, write, user } = openNote();
  expect(homieButton()).toHaveTextContent("Let little homie write it");
  expect(homieButton()).not.toHaveAttribute("aria-disabled");
  await user.click(homieButton());
  expect(homieButton()).toHaveTextContent("Little homie is writing...");
  expect(homieButton()).toHaveAttribute("aria-disabled", "true");
  // One note at a time.
  await user.click(homieButton());
  expect(write).toHaveBeenCalledTimes(1);

  await asked[0].answer({ text: homieText, reason: null });
  expect(noteBox()).toHaveValue(homieText);
  expect(homieButton()).toHaveTextContent("Let little homie write it");
  // Nothing is saved until the coach clicks.
  expect(save).not.toHaveBeenCalled();
  await user.type(noteBox(), " Watch this.");
  await user.click(screen.getByRole("button", { name: "Save to Evaluation" }));
  expect(save).toHaveBeenCalledExactlyOnceWith(`${homieText} Watch this.`, true);
});

it("keeps what the coach typed, before and while little homie writes, and puts its note on a new line", async () => {
  const { asked, user } = openNote();
  await user.type(noteBox(), "Mine.");
  await user.click(homieButton());
  await user.type(noteBox(), " Still mine.");
  await asked[0].answer({ text: homieText, reason: null });
  expect(noteBox()).toHaveValue(`Mine. Still mine.\n${homieText}`);
});

it("is the coach's own note again once the coach clears the box", async () => {
  const { asked, save, user } = openNote();
  await user.click(homieButton());
  await asked[0].answer({ text: homieText, reason: null });
  await user.clear(noteBox());
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(save).toHaveBeenLastCalledWith("", false);
  await user.type(noteBox(), "My own words.");
  await user.click(screen.getByRole("button", { name: "Save to Evaluation" }));
  expect(save).toHaveBeenLastCalledWith("My own words.", false);
});

it("stays little homie's note while nine of its words in a row are left, and is the coach's own after that", async () => {
  const { asked, save, user } = openNote();
  await user.click(homieButton());
  await asked[0].answer({ text: homieText, reason: null });
  const saved = async (text: string) => {
    // Select all and type over it, with no empty box in between.
    fireEvent.change(noteBox(), { target: { value: text } });
    await user.click(screen.getByRole("button", { name: "Save to Evaluation" }));
    return save.mock.lastCall;
  };
  expect(await saved("They were recorded in B Site most rounds.")).toEqual(["They were recorded in B Site most rounds.", false]);
  expect(await saved("They were recorded in B Site in 3 of 4 rounds.")).toEqual(["They were recorded in B Site in 3 of 4 rounds.", true]);
  expect(await saved("My own words on B Site.")).toEqual(["My own words on B Site.", false]);
});

it("keeps a short note of little homie's marked only while all of it is there", async () => {
  const { asked, save, user } = openNote();
  await user.click(homieButton());
  await asked[0].answer({ text: "Hold B.", reason: null });
  await user.click(screen.getByRole("button", { name: "Save to Evaluation" }));
  expect(save).toHaveBeenLastCalledWith("Hold B.", true);
  fireEvent.change(noteBox(), { target: { value: "Hold A." } });
  await user.click(screen.getByRole("button", { name: "Save to Evaluation" }));
  expect(save).toHaveBeenLastCalledWith("Hold A.", false);
});

it("puts a second note in place of the first, or under it once the coach changed it", async () => {
  const { asked, save, user } = openNote();
  const again = "Costs $& or $1 for both teams in an invented round.";
  await user.type(noteBox(), "Mine.");
  await user.click(homieButton());
  await asked[0].answer({ text: homieText, reason: null });
  await user.type(noteBox(), " Watch this.");
  await user.click(homieButton());
  await asked[1].answer({ text: again, reason: null });
  expect(noteBox()).toHaveValue(`Mine.\n${again} Watch this.`);

  fireEvent.change(noteBox(), { target: { value: "Mine.\nCosts $& or $1 for both teams in an odd round." } });
  await user.click(homieButton());
  await asked[2].answer({ text: homieText, reason: null });
  expect(noteBox()).toHaveValue(`Mine.\nCosts $& or $1 for both teams in an odd round.\n${homieText}`);
  // The changed one is still little homie's when only it is left.
  fireEvent.change(noteBox(), { target: { value: "Mine.\nCosts $& or $1 for both teams in an odd round." } });
  await user.click(screen.getByRole("button", { name: "Save to Evaluation" }));
  expect(save).toHaveBeenLastCalledWith("Mine.\nCosts $& or $1 for both teams in an odd round.", true);
});

it.each(["Cancel", "Close", "Escape"])("stops waiting for little homie when the note is closed with %s", async (way) => {
  const { asked, save, user } = openNote();
  await user.click(homieButton());
  if (way === "Escape") await user.keyboard("{Escape}");
  else await user.click(screen.getByRole("button", { name: way }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(asked[0].signal.aborted).toBe(true);
  await asked[0].answer({ text: homieText, reason: null });
  expect(save).not.toHaveBeenCalled();
});

it("saves the coach's words while little homie writes, and its late note changes nothing", async () => {
  const { asked, save, user } = openNote();
  await user.type(noteBox(), "Mine.");
  await user.click(homieButton());
  await user.click(screen.getByRole("button", { name: "Save to Evaluation" }));
  expect(save).toHaveBeenCalledExactlyOnceWith("Mine.", false);
  expect(asked[0].signal.aborted).toBe(true);
  await asked[0].answer({ text: homieText, reason: null });
  expect(noteBox()).toHaveValue("Mine.");
});

it("says in plain words why little homie wrote nothing, and lets the coach ask again", async () => {
  const { asked, save, user } = openNote();
  await user.type(noteBox(), "Mine.");
  await user.click(homieButton());
  await asked[0].answer({ text: null, reason: "No rounds are picked, so there is nothing to count." });
  expect(screen.getByRole("alert")).toHaveTextContent("No rounds are picked, so there is nothing to count.");

  await user.click(homieButton());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  await asked[1].fail(new ApiError("Little homie is still busy with the last thing you asked.", 409, true));
  expect(screen.getByRole("alert")).toHaveTextContent("Little homie is still busy with the last thing you asked.");

  await user.click(homieButton());
  await asked[2].fail(new TypeError("Invented fault"));
  expect(screen.getByRole("alert")).toHaveTextContent("Little homie couldn't write a note. Try again, or write your own.");
  expect(homieButton()).not.toHaveAttribute("aria-disabled");
  expect(noteBox()).toHaveValue("Mine.");
  await user.click(screen.getByRole("button", { name: "Save to Evaluation" }));
  expect(save).toHaveBeenCalledExactlyOnceWith("Mine.", false);
});
