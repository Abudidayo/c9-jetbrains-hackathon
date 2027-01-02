import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { getMapByName } from "../../map";
import { abilityColour } from "../../map/mapTheme";
import { MAP_SIZE, mapProjection } from "../../map/projection";
import { GameReview } from "../GameReview";
import { expectRound, openSettings } from "../roundPlayer.testing";
import { MARK_SIZE } from "./UtilityMap";

// No game art installed, as in CI: the abilities come from the tracked catalog and have no icons.
vi.mock(import("../../map/installedAssets"), () => ({ installedCatalog: undefined, installedImages: {} }));
// A real team's logo, installed. The other tests' teams are invented and keep their initials.
vi.mock(import("../../teams/installedLogos"), () => ({ installedTeamLogos: { "188": "/logos/cloud9.png" } }));

type UtilityStats = components["schemas"]["UtilityStats"];
type AbilityUse = components["schemas"]["AbilityUse"];

// Invented practice game: two rounds. North is the coach's team (the first team, no team saved), South the opponent.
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
    score_after: [{ team_id: "a", rounds_won: number - 4 }, { team_id: "b", rounds_won: 4 }],
    teams: [],
    missing: {},
  })),
  missing: {},
};

const gameId = inventedGame.id;
const path = `/games/${encodeURIComponent(gameId)}`;
const ref = (round_number: number) => ({ game_id: gameId, round_number });

function castAt(round: number, seconds: number, afterBuy: number | null, position: { x: number; y: number } | null,
  place: string | null, player = "cy", ability = "dark-cover", team = "b"): AbilityUse {
  return {
    game_id: gameId, round_number: round, at: `2030-01-01T${round}:00:${String(seconds).padStart(2, "0")}Z`,
    seconds, seconds_after_buy_phase: afterBuy, team_id: team, player_id: player, agent: team === "b" ? "Omen" : "Jett",
    ability_id: ability, side: round === 12 ? "defender" : "attacker", part: "before_plant",
    screen_deploy: false, cast_position: position, position_source: position ? "feed" : null,
    place, place_status: place ? "named" : position ? "elsewhere" : "no_position", missing: {},
  };
}

const part = (name: "before_plant" | "after_plant", played: number[], used: number[], count: number) => (
  { part: name, rounds_played: played.map(ref), rounds_used: used.map(ref), use_count: count }
);

// Cy smoked A Site in both rounds and once from somewhere not recorded. Their Paranoia was held and never used.
const smokes = [
  castAt(12, 20, 5, { x: 6000, y: -6500 }, "A Site"),
  castAt(13, 40, 25, { x: 6860, y: -6000 }, "A Site"),
  castAt(13, 55, 40, null, null),
];

function stats(overrides: Partial<UtilityStats> = {}): UtilityStats {
  return {
    rule: { parts: ["before_plant", "after_plant"], plant_event: "player-completed-plantBomb", summary: "Invented rule." },
    place_rule: { radius: 1500, summary: "A use is at the nearest named place within 15 metres. It is where the player stood, not where it landed." },
    filters: { side: "attacker", part: null, team_id: null, player_id: null, ability: null },
    counted_over: { games: [{ game_id: gameId, round_numbers: [12, 13] }] },
    players: [
      { team_id: "a", player_id: "ana", name: "Ana", agent: "Jett", rounds_without_inventory: [], missing: {} },
      { team_id: "b", player_id: "dee", name: "Dee", agent: "Raze", rounds_without_inventory: [], missing: {} },
      { team_id: "b", player_id: "cy", name: "Cy", agent: "Omen", rounds_without_inventory: [ref(13)], missing: {} },
    ],
    abilities: [
      {
        team_id: "a", player_id: "ana", agent: "Jett", ability_id: "cloudburst",
        uses: [castAt(12, 9, 4, { x: 2000, y: 1000 }, "B Main", "ana", "cloudburst", "a")], sides: [],
        overall: {
          rounds_played: [ref(12), ref(13)], rounds_used: [ref(12)], rounds_unknown: [], use_count: 1,
          parts: [part("before_plant", [12, 13], [12], 1), part("after_plant", [12], [], 0)],
          usual_time: { from_seconds: 0, to_seconds: 5, covers: "all", uses_timed: 1, uses_in_range: 1 }, uses_untimed: 0,
          places: [{ place: "B Main", status: "named", use_count: 1, rounds_used: [ref(12)] }],
        },
      },
      {
        team_id: "b", player_id: "cy", agent: "Omen", ability_id: "paranoia", uses: [], sides: [],
        overall: {
          rounds_played: [ref(12), ref(13)], rounds_used: [], rounds_unknown: [ref(13)], use_count: 0,
          parts: [part("before_plant", [12, 13], [], 0), part("after_plant", [12], [], 0)], usual_time: null, uses_untimed: 0,
          places: [],
        },
      },
      {
        team_id: "b", player_id: "cy", agent: "Omen", ability_id: "dark-cover", uses: smokes, sides: [],
        overall: {
          rounds_played: [ref(12), ref(13)], rounds_used: [ref(12), ref(13)], rounds_unknown: [], use_count: 3,
          parts: [part("before_plant", [12, 13], [12, 13], 3), part("after_plant", [12], [], 0)],
          usual_time: { from_seconds: 5, to_seconds: 40, covers: "all", uses_timed: 3, uses_in_range: 3 }, uses_untimed: 0,
          places: [
            { place: "A Site", status: "named", use_count: 2, rounds_used: [ref(12), ref(13)] },
            { place: null, status: "no_position", use_count: 1, rounds_used: [ref(13)] },
          ],
        },
      },
    ],
    excluded_rounds: [{ game_id: gameId, round_number: 14, reason: "no_timeline", team_id: null }],
    excluded_uses: [],
    excluded_use_rounds: [],
    ...overrides,
  };
}

// On defense, Cy used the smoke in round 12 only, and never the Paranoia.
const onDefense = stats({
  filters: { side: "defender", part: null, team_id: null, player_id: null, ability: null },
  abilities: stats().abilities.map((row) => row.player_id !== "cy" ? row : row.ability_id === "paranoia" ? {
    ...row, overall: { ...row.overall, rounds_played: [ref(12)], rounds_unknown: [], parts: [] },
  } : {
    ...row,
    uses: smokes.slice(0, 1),
    overall: {
      ...row.overall, rounds_played: [ref(12)], rounds_used: [ref(12)], use_count: 1, parts: [],
      usual_time: { from_seconds: 5, to_seconds: 5, covers: "all", uses_timed: 1, uses_in_range: 1 }, uses_untimed: 0,
      places: [{ place: "A Site", status: "named", use_count: 1, rounds_used: [ref(12)] }],
    },
  }),
});

/** The answer with Cy's smoke changed. */
const withSmoke = (change: (row: UtilityStats["abilities"][number]) => UtilityStats["abilities"][number]) =>
  stats({ abilities: stats().abilities.map((row) => row.ability_id === "dark-cover" ? change(row) : row) });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openUtilityTab(answer: (query: URLSearchParams) => Response | Promise<Response> =
  (query) => Response.json(query.get("side") === "defender" ? onDefense : stats()), game = detail) {
  const user = userEvent.setup();
  const fetchApi = vi.fn(async (url: string) => {
    if (url === `/api${path}`) return Response.json(game);
    if (url === "/api/work/my-team") return Response.json({ detail: "No saved work here yet." }, { status: 404 });
    if (url.startsWith(`/api${path}/stats/utility`)) return answer(new URL(url, "http://invented").searchParams);
    if (url === `/api/work${path}/drawings`) return Response.json({ detail: "No saved work here yet." }, { status: 404 });
    if (url.startsWith(`/api${path}/rounds/`)) {
      return Response.json({ game_id: gameId, round_number: 12, players: [], events: [], missing: {} });
    }
    throw new Error(`Unexpected URL: ${url}`);
  });
  vi.stubGlobal("fetch", fetchApi);
  render(
    <MemoryRouter initialEntries={[`/library${path}`]}>
      <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
    </MemoryRouter>,
  );
  await user.click(await screen.findByRole("tab", { name: "Utility" }));
  const utilityRequests = () => fetchApi.mock.calls.map(([url]) => url).filter((url) => url.includes("/stats/utility"));
  return { user, utilityRequests };
}

const panel = () => screen.getByRole("region", { name: "Utility" });
const marks = () => within(screen.getByRole("region", { name: "Utility map" })).queryAllByRole("button", { name: /Watch in the Replay/ });
/** The colour the map draws the marks in. */
const markColour = () => document.querySelector<SVGGElement>(".utility-marks")!.style.getPropertyValue("--ability");

it("names rounds left out of Utility when their event times were missing or out of order", async () => {
  await openUtilityTab(() => Response.json(stats({
    excluded_rounds: [{ game_id: gameId, round_number: 15, reason: "times_unusable", team_id: null }],
  })));
  expect(await screen.findByText("Round 15 left out: some event times were missing or out of order.")).toBeVisible();
});

it("opens on the opponent's player who used something, and their most used ability", async () => {
  await openUtilityTab();
  expect(await screen.findByRole("heading", { name: "Omen Dark Cover" })).toBeVisible();
  expect(within(panel()).getByRole("button", { name: "South" })).toHaveAttribute("aria-pressed", "true");
  expect(within(panel()).getByRole("button", { name: "Cy, Omen" })).toHaveAttribute("aria-pressed", "true");
  // Tiles in the order of the keys a player presses (Dark Cover is E, Paranoia is Q), each with its count.
  const tiles = within(screen.getByRole("group", { name: "Abilities" })).getAllByRole("button");
  // Cy's inventory was not recorded in round 13, so the Paranoia is counted over round 12 only.
  // Most used first, as on the board. Each row: the ability's mark, its name, its key and its count.
  expect(tiles.map((tile) => tile.textContent)).toEqual(["DCDark CoverE2 of 2", "PParanoiaQ0 of 1 known"]);
  // Each ability keeps its own colour, the one its marks have on the map.
  expect(tiles.map((tile) => tile.style.getPropertyValue("--ability"))).toEqual([abilityColour("Ability2"), abilityColour("Ability1")]);
  expect(screen.getByText(/Cy used it in 2 of 2 attack rounds/)).toHaveTextContent(
    "Cy used it in 2 of 2 attack rounds, between 0:05 and 0:40 (3 of 3 timed uses).",
  );
});

it("draws each use where the player stood, with its icon or name, and never a use with no position", async () => {
  await openUtilityTab();
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  const found = marks();
  expect(found.map((mark) => mark.getAttribute("aria-label"))).toEqual([
    "Dark Cover, round 12, 0:05 after the barriers dropped, A Site. Watch in the Replay",
    "Dark Cover, round 13, 0:25 after the barriers dropped, A Site. Watch in the Replay",
  ]);
  const projection = mapProjection(getMapByName("Ascent")!, "attacker");
  const stood = projection.project(smokes[0].cast_position!);
  const object = found[0].closest("foreignObject")!;
  expect(Number(object.getAttribute("x")) + MARK_SIZE / 2).toBeCloseTo(stood.x);
  expect(Number(object.getAttribute("y")) + MARK_SIZE / 2).toBeCloseTo(stood.y);
  // The mark is in the ability's colour, whoever used it. Without installed icons it shows the name's letters, never a
  // broken image.
  expect(markColour()).toBe(abilityColour("Ability2"));
  expect(found[0]).toHaveTextContent("DC");
  expect(within(found[0]).queryByRole("img")).toBeNull();
  // Omen places his smoke from afar, so the key and the panel say the marks are only where he stood.
  const key = screen.getByText(/where Cy stood when using Dark Cover\. It is placed from afar, so where it acted is not in the data\./);
  expect(document.querySelector(".utility-marks")).toHaveAttribute("data-afar", "true");
  expect(screen.getByText("Where Cy stood to cast it")).toBeVisible();
  expect(key).toBeVisible();
  // The key is in the map's own notices row above the map, so it never covers a notice.
  expect(key.closest("figcaption")).toHaveClass("map-notices");
  expect(screen.getByText("1 use with no recorded position is not on the map.")).toBeVisible();
});

it("shows what every count is over and what is missing from it", async () => {
  await openUtilityTab();
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  const where = within(screen.getByRole("list", { name: "Where" })).getAllByRole("button");
  expect(where.map((row) => row.textContent)).toEqual(["A Site2 of 2", "Place unknownno position1 of 2"]);
  expect(where[0]).toHaveAccessibleName("A Site: cast from here in 2 of 2 rounds, 2 uses");
  expect(screen.getByText(/Inventory not recorded in 1 round \(13\), so an ability not used there is unknown/)).toBeVisible();
  expect(screen.getByText("Round 14 left out: no recording of what happened.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Where" })).toHaveAttribute("title", expect.stringMatching(/nearest named place within 15 metres/));
  // Omen's other abilities have no row in the rounds counted: unknown, never shown as unused.
  expect(screen.getByText("Shrouded Step, From the Shadows: not recorded"))
    .toHaveAttribute("title", expect.stringMatching(/^No record in the rounds counted/));
});

it("shows only one place's uses while pointing at it, and keeps it on a click with its rounds", async () => {
  const { user } = await openUtilityTab();
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  expect(marks()).toHaveLength(2);
  const [aSite, unknown] = within(screen.getByRole("list", { name: "Where" })).getAllByRole("button");

  // The uses with no position have no mark, so pointing at them leaves the map empty.
  fireEvent.pointerEnter(unknown);
  expect(marks()).toHaveLength(0);
  fireEvent.pointerLeave(unknown);
  expect(marks()).toHaveLength(2);

  await user.click(aSite);
  expect(aSite).toHaveAttribute("aria-pressed", "true");
  expect(marks()).toHaveLength(2);
  expect(screen.getByRole("heading", { name: "A Site - 2 rounds" })).toBeVisible();
  expect(screen.queryByText(/Point at a place/)).toBeNull();

  await user.click(screen.getByRole("button", { name: "Watch round 13 in the Replay" }));
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");
  expectRound(13);
  expect(screen.getByRole("slider", { name: "Time in round" })).toHaveValue("37");

  // Back in Utility, the kept place is still kept.
  await user.click(screen.getByRole("tab", { name: "Utility" }));
  expect(screen.getByRole("button", { name: /^A Site: cast from here/ })).toHaveAttribute("aria-pressed", "true");
});

it("keeps the drawing shortcuts for the map: a key pressed in the Utility panel does not pick a drawing tool", async () => {
  const { user } = await openUtilityTab();
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  const tools = within(screen.getByRole("toolbar", { name: "Drawing tools" }));
  const pen = () => tools.getByRole("button", { name: "Pen" });
  expect(pen()).toHaveAttribute("aria-pressed", "false");

  // Focus is on a button of the panel: the letter belongs to the panel, and Ctrl+Z is not an Undo of the drawing.
  within(panel()).getByRole("button", { name: "North" }).focus();
  await user.keyboard("p");
  expect(pen()).toHaveAttribute("aria-pressed", "false");
  const undo = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
  fireEvent(document.activeElement!, undo);
  expect(undo.defaultPrevented).toBe(false);

  // The same key on the map is still a shortcut.
  screen.getByRole("group", { name: "Drawing area" }).focus();
  await user.keyboard("p");
  expect(pen()).toHaveAttribute("aria-pressed", "true");
});

it("opens the Replay 3 seconds before a use when its mark is clicked", async () => {
  const { user } = await openUtilityTab();
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  await user.click(marks()[0]);
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveFocus();
  expectRound(12);
  expect(screen.getByRole("slider", { name: "Time in round" })).toHaveValue("17");
});

it("treats a cast with no recorded side as unknown rather than zero attack rounds", async () => {
  const row = stats().abilities[2];
  const answer = stats({
    counted_over: { games: [{ game_id: gameId, round_numbers: [12] }] },
    players: [{ ...stats().players[2], rounds_without_inventory: [] }],
    abilities: [{ ...row, uses: [], overall: { ...row.overall, rounds_played: [], rounds_used: [], use_count: 0,
      parts: [], places: [], usual_time: null } }],
    excluded_rounds: [{ game_id: gameId, round_number: 12, reason: "no_side", team_id: "b" }],
  });
  await openUtilityTab(() => Response.json(answer), { ...detail, rounds: detail.rounds!.slice(0, 1) });
  expect(await screen.findByText(/unknown whether Cy played any attack rounds/)).toBeVisible();
  expect(within(panel()).getByRole("button", { name: "Dark Cover, not known: side not recorded" })).toBeVisible();
  expect(panel()).not.toHaveTextContent(/played no|No rounds/);
});

it("always asks for one side, never both, and keeps each answer", async () => {
  const { user, utilityRequests } = await openUtilityTab();
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  // With no round recording a side, the tab opens on attack.
  expect(utilityRequests()).toEqual([`/api${path}/stats/utility?side=attacker`]);
  const side = within(screen.getByRole("group", { name: "Side" }));
  expect(side.getAllByRole("button").map((button) => button.textContent)).toEqual(["Attack", "Defense"]);
  expect(side.getByRole("button", { name: "Attack" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText(/Cy used it in 2 of 2 attack rounds/)).toBeVisible();

  await user.click(side.getByRole("button", { name: "Defense" }));
  expect(await screen.findByText(/Cy used it in 1 of 1 defense round,/)).toHaveTextContent("at 0:05 (1 of 1 timed use)");
  expect(marks()).toHaveLength(1);

  await user.click(within(screen.getByRole("group", { name: "Part of the round" })).getByRole("button", { name: "After the plant" }));
  expect(utilityRequests().at(-1)).toBe(`/api${path}/stats/utility?side=defender&part=after_plant`);

  await user.click(within(screen.getByRole("group", { name: "Part of the round" })).getByRole("button", { name: "Whole round" }));
  await user.click(side.getByRole("button", { name: "Attack" }));
  expect(await screen.findByText(/Cy used it in 2 of 2 attack rounds/)).toBeVisible();
  // Every question was for one side, and going back to a side already counted asks nothing new.
  expect(utilityRequests().every((url) => /[?&]side=(attacker|defender)(&|$)/.test(url))).toBe(true);
  expect(utilityRequests()).toHaveLength(3);
});

it("opens on the side the team shown played first, and keeps a side the coach picked for the other team", async () => {
  // Invented: South, the opponent, started on defense, so North started on attack.
  const sideOf = (team: string, number: number) => (number <= 12) === (team === "b") ? "defender" : "attacker";
  const sided = {
    ...detail,
    rounds: (detail.rounds ?? []).map((round) => ({
      ...round,
      teams: ["a", "b"].map((team_id) => ({
        team_id, side: sideOf(team_id, round.number), credits: null, loadout_value: null, missing: {},
      })),
    })),
  };
  const { user, utilityRequests } = await openUtilityTab(undefined, sided);
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  expect(utilityRequests()).toEqual([`/api${path}/stats/utility?side=defender`]);
  const side = () => within(screen.getByRole("group", { name: "Side" }));
  expect(side().getByRole("button", { name: "Defense" })).toHaveAttribute("aria-pressed", "true");

  // North started on attack, so its tab opens there, while nothing was picked.
  await user.click(within(panel()).getByRole("button", { name: "North" }));
  expect(side().getByRole("button", { name: "Attack" })).toHaveAttribute("aria-pressed", "true");
  expect(utilityRequests().at(-1)).toBe(`/api${path}/stats/utility?side=attacker`);

  // A side the coach picked stays when the team changes.
  await user.click(side().getByRole("button", { name: "Defense" }));
  await user.click(within(panel()).getByRole("button", { name: "South" }));
  expect(side().getByRole("button", { name: "Defense" })).toHaveAttribute("aria-pressed", "true");
});

it("picks the coach's team, a player and an ability", async () => {
  const { user } = await openUtilityTab();
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  await user.click(within(panel()).getByRole("button", { name: "Paranoia, used in 0 of 1 known round, 1 round not known" }));
  expect(screen.getByRole("heading", { name: "Omen Paranoia" })).toBeVisible();
  // Cy's inventory was not recorded in round 13, so only round 12 is a round the Paranoia was not used in.
  expect(screen.getByText(/^Cy used it in/)).toHaveTextContent(/^Cy used it in 0 of 1 known attack round \(round 13 not known\)\.$/);
  expect(screen.getByText("Not used in attack round 12; round 13 not known.")).toBeVisible();
  expect(marks()).toHaveLength(0);
  expect(screen.queryByText(/Each mark is where/)).toBeNull();

  await user.click(within(panel()).getByRole("button", { name: "Dee, Raze" }));
  expect(screen.getByText("No ability of Dee was recorded in the rounds counted.")).toBeVisible();

  await user.click(within(panel()).getByRole("button", { name: "North" }));
  expect(screen.getByRole("heading", { name: "Jett Cloudburst" })).toBeVisible();
  expect(markColour()).toBe(abilityColour("Grenade"));
  // A thrown smoke is said to be where the player stood, not where it landed, with solid marks and no "from afar" note.
  expect(screen.getByText(/where Ana stood when using Cloudburst, not where it landed/)).toBeVisible();
  expect(document.querySelector(".utility-marks")).not.toHaveAttribute("data-afar");
  expect(screen.queryByText(/placed from afar/)).toBeNull();
  expect(screen.getByRole("button", { name: /^B Main: used here in 1 of 2 rounds/ })).toBeVisible();
});

it("keeps the last numbers in their own words, dimmed and labelled, while the next filter loads", async () => {
  let answerDefense: (response: Response) => void = () => {};
  const { user } = await openUtilityTab((query) => query.get("side") === "defender"
    ? new Promise<Response>((resolve) => { answerDefense = resolve; })
    : Response.json(stats()));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });

  await user.click(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Defense" }));
  // The defense answer is on its way. The numbers on screen are still for attack and must say so.
  expect(within(panel()).getByRole("status")).toHaveTextContent(
    "Loading the new counts. Until then, these are for attack rounds, the whole round.",
  );
  expect(screen.getByText(/^Cy used it in/)).toHaveTextContent("Cy used it in 2 of 2 attack rounds, between 0:05 and 0:40");
  expect(panel().querySelector(".utility-shown")).toHaveAttribute("data-stale", "true");
  expect(marks()[0].closest(".utility-marks")).toHaveAttribute("data-stale", "true");
  const map = screen.getByRole("region", { name: "Utility map" });
  expect(map).toHaveTextContent("Marks for attack rounds, the whole round.");

  answerDefense(Response.json(onDefense));
  expect(await screen.findByText(/Cy used it in 1 of 1 defense round,/)).toBeVisible();
  expect(within(panel()).queryByRole("status")).toBeNull();
  expect(panel().querySelector(".utility-shown")).not.toHaveAttribute("data-stale");
  expect(marks()[0].closest(".utility-marks")).not.toHaveAttribute("data-stale");
  expect(map).toHaveTextContent("Marks for defense rounds, the whole round.");
});

it("says one round as one round", async () => {
  const { user } = await openUtilityTab((query) => Response.json(query.get("side") === "defender" ? onDefense : stats()));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  await user.click(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Defense" }));
  await user.click(await within(panel()).findByRole("button", { name: "Paranoia, used in 0 of 1 round" }));
  expect(screen.getByText("Not used in this defense round.")).toBeVisible();
  expect(within(panel()).getByRole("button", { name: "Dark Cover, used in 1 of 1 round" })).toBeVisible();
});

it("lets go of a kept place that the next filter has no use at", async () => {
  const { user } = await openUtilityTab();
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  await user.click(screen.getByRole("button", { name: /^Place unknown \(no position\): cast from here/ }));
  expect(marks()).toHaveLength(0);

  // On defense Cy's smoke has a position every time, so there is no "Place unknown" row to keep.
  await user.click(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Defense" }));
  await screen.findByText(/Cy used it in 1 of 1 defense round,/);
  expect(screen.queryByRole("button", { name: /^Place unknown/ })).toBeNull();
  expect(marks()).toHaveLength(1);
  expect(screen.queryByText(/Point at a place/)).toBeNull();
});

it("says how many uses were left out because the player's team could not be confirmed, on every team", async () => {
  const leftOut = (round_number: number, at: string) => (
    { game_id: gameId, round_number, at, player_id: "zed", ability_id: "dark-cover", reason: "ambiguous_team" as const }
  );
  const { user } = await openUtilityTab(() => Response.json(stats({
    excluded_uses: [leftOut(12, "2030-01-01T12:00:30Z"), leftOut(13, "2030-01-01T13:00:10Z"), leftOut(13, "2030-01-01T13:00:20Z")],
    excluded_use_rounds: [ref(12), ref(13)],
  })));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  const note = "3 uses left out because the player's team could not be confirmed (rounds 12, 13).";
  expect(screen.getByText(note)).toBeVisible();
  await user.click(within(panel()).getByRole("button", { name: "Dee, Raze" }));
  expect(screen.getByText(note)).toBeVisible();
  await user.click(within(panel()).getByRole("button", { name: "North" }));
  expect(screen.getByText(note)).toBeVisible();
});

it("says why there is no usual time when no use has one", async () => {
  await openUtilityTab(() => Response.json(withSmoke((row) => ({
    ...row,
    uses: row.uses.map((use) => ({ ...use, seconds_after_buy_phase: null })),
    overall: { ...row.overall, usual_time: null, uses_untimed: 3 },
  }))));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  expect(screen.getByText(/^Cy used it in/)).toHaveTextContent(/^Cy used it in 2 of 2 attack rounds\.$/);
  expect(screen.getByText("3 uses have no time, because the round did not record when the barriers dropped.")).toBeVisible();
});

it("shows a player with no known agent as a question mark, named for screen readers", async () => {
  await openUtilityTab(() => Response.json(stats({
    players: [...stats().players, { team_id: "b", player_id: "ed", name: "Ed", agent: null, rounds_without_inventory: [], missing: {} }],
  })));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  expect(within(panel()).getByRole("button", { name: "Ed, Agent unknown" })).toHaveTextContent(/^\?$/);
});

it("draws two uses at the same moment as two marks", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const twin = { ...smokes[0], cast_position: { x: 6000, y: -5800 } };
  await openUtilityTab(() => Response.json(withSmoke((row) => ({ ...row, uses: [smokes[0], twin, ...smokes.slice(1)] }))));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  expect(marks()).toHaveLength(3);
  expect(error.mock.calls.flat().join(" ")).not.toMatch(/same key/);
  error.mockRestore();
});

it("hides the marks of other places, so they cannot be clicked or reached by keyboard", async () => {
  const bMain = castAt(12, 30, 15, { x: 2000, y: 1000 }, "B Main");
  const { user } = await openUtilityTab(() => Response.json(withSmoke((row) => ({
    ...row,
    uses: [...row.uses, bMain],
    overall: {
      ...row.overall,
      places: [...row.overall.places, { place: "B Main", status: "named", use_count: 1, rounds_used: [ref(12)] }],
    },
  }))));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  const label = (mark: HTMLElement) => mark.getAttribute("aria-label")!.split(", ").at(-1);
  expect(marks().map(label)).toEqual(["A Site. Watch in the Replay", "A Site. Watch in the Replay", "B Main. Watch in the Replay"]);

  await user.click(screen.getByRole("button", { name: /^A Site: cast from here/ }));
  expect(marks().map(label)).toEqual(["A Site. Watch in the Replay", "A Site. Watch in the Replay"]);
  expect(document.querySelectorAll(".utility-mark")).toHaveLength(2);

  // Pointing at another place while one is kept shows only the place pointed at.
  const b = screen.getByRole("button", { name: /^B Main: cast from here/ });
  fireEvent.pointerEnter(b);
  expect(marks().map(label)).toEqual(["B Main. Watch in the Replay"]);
  fireEvent.pointerLeave(b);
  expect(marks().map(label)).toEqual(["A Site. Watch in the Replay", "A Site. Watch in the Replay"]);
});

it("gathers uses at the same spot into one mark that lists each of them, by mouse and by keyboard", async () => {
  // Round 13's smoke from exactly where round 12's was, and another a hair away.
  const same = { ...smokes[1], cast_position: { ...smokes[0].cast_position! } };
  const near = { ...castAt(13, 50, 35, { x: 6030, y: -6470 }, "A Site") };
  const { user } = await openUtilityTab(() => Response.json(withSmoke((row) => ({ ...row, uses: [smokes[0], same, near] }))));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  expect(marks()).toHaveLength(0);
  const stack = within(screen.getByRole("region", { name: "Utility map" }))
    .getByRole("button", { name: "Dark Cover, 3 uses here. Show them" });
  expect(stack).toHaveTextContent("3");
  expect(stack).toHaveAttribute("aria-expanded", "false");

  await user.click(stack);
  expect(stack).toHaveAttribute("aria-expanded", "true");
  const list = screen.getByRole("group", { name: "Dark Cover, 3 uses here" });
  const uses = within(list).getAllByRole("button");
  expect(uses.map((use) => use.getAttribute("aria-label"))).toEqual([
    "Dark Cover, round 12, 0:05 after the barriers dropped, A Site. Watch in the Replay",
    "Dark Cover, round 13, 0:25 after the barriers dropped, A Site. Watch in the Replay",
    "Dark Cover, round 13, 0:35 after the barriers dropped, A Site. Watch in the Replay",
  ]);
  expect(uses[0]).toHaveFocus();

  // A click on the mark closes its list, and another opens it again.
  await user.click(stack);
  expect(screen.queryByRole("group", { name: "Dark Cover, 3 uses here" })).toBeNull();
  await user.click(stack);

  // Escape closes the list and gives the focus back to the mark; Enter opens it again.
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("group", { name: "Dark Cover, 3 uses here" })).toBeNull();
  expect(stack).toHaveFocus();
  await user.keyboard("{Enter}");
  await user.tab();
  expect(within(screen.getByRole("group", { name: "Dark Cover, 3 uses here" })).getAllByRole("button")[1]).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");
  expectRound(13);
  expect(screen.getByRole("slider", { name: "Time in round" })).toHaveValue("37");
});

it("keeps each recorded place when two cast marks cover each other", async () => {
  const { unproject } = mapProjection(getMapByName("Ascent")!, "attacker");
  const uses = [
    castAt(12, 20, 5, unproject({ x: 500, y: 500 }), "A Site"),
    castAt(13, 40, 25, unproject({ x: 525, y: 500 }), "A Main"),
  ];
  const { user } = await openUtilityTab(() => Response.json(withSmoke((row) => ({ ...row, uses }))));
  const stack = await screen.findByRole("button", { name: "Dark Cover, 2 nearby uses. Show them" });
  await user.click(stack);
  const list = within(screen.getByRole("group", { name: "Dark Cover, 2 nearby uses" })).getAllByRole("button");
  expect(list.map((use) => use.getAttribute("aria-label"))).toEqual([
    "Dark Cover, round 12, 0:05 after the barriers dropped, A Site. Watch in the Replay",
    "Dark Cover, round 13, 0:25 after the barriers dropped, A Main. Watch in the Replay",
  ]);
});

it("keeps the keyboard on the places while an open list goes and comes back", async () => {
  // Two uses at one spot of A Site, so pointing at the place without a position hides their list.
  const uses = [smokes[0], { ...smokes[1], cast_position: { ...smokes[0].cast_position! } }];
  const { user } = await openUtilityTab(() => Response.json(withSmoke((row) => ({ ...row, uses }))));
  await user.click(await screen.findByRole("button", { name: "Dark Cover, 2 uses here. Show them" }));
  const openedList = () => screen.queryByRole("group", { name: "Dark Cover, 2 uses here" });
  expect(openedList()).toBeVisible();

  const [aSite, unknown] = within(screen.getByRole("list", { name: "Where" })).getAllByRole("button");
  act(() => unknown.focus());
  expect(openedList()).toBeNull();
  await user.tab({ shift: true });
  expect(openedList()).toBeVisible();
  expect(aSite).toHaveFocus();
});

it.each([
  [true, "No player of this team was recorded in the rounds counted."],
  [false, "No player of this team was recorded in this game."],
] as const)("scopes a missing team's players to the evidence when rounds were left out: %s", async (excluded, expected) => {
  await openUtilityTab(() => Response.json(stats({
    players: [], abilities: [],
    excluded_rounds: excluded ? [{ ...ref(14), team_id: null, reason: "times_unusable" }] : [],
  })));
  expect(await screen.findByText(/No player of this team/)).toHaveTextContent(expected);
});

it.each([
  [true, "the rounds counted"],
  [false, "this game"],
] as const)("scopes an ability with no record to the evidence when rounds were left out: %s", async (excluded, scope) => {
  const { user } = await openUtilityTab(() => Response.json(stats({
    excluded_rounds: excluded ? [{ ...ref(14), team_id: null, reason: "times_unusable" }] : [],
  })));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  expect(screen.getByText("Shrouded Step, From the Shadows: not recorded"))
    .toHaveAttribute("title", `No record in ${scope}, so not known whether they were used`);
  await user.click(within(panel()).getByRole("button", { name: "Dee, Raze" }));
  expect(screen.getByText(/^No ability of Dee was recorded/)).toHaveTextContent(`No ability of Dee was recorded in ${scope}.`);
});

it("shows what was left out even when no player of the team is left to pick", async () => {
  // Zed was South's only player, but was also seen on North, so the service leaves their use out.
  await openUtilityTab(() => Response.json(stats({
    players: stats().players.filter((player) => player.team_id === "a"),
    abilities: stats().abilities.filter((row) => row.team_id === "a"),
    excluded_uses: [{ game_id: gameId, round_number: 12, at: "2030-01-01T12:00:30Z", player_id: "zed", ability_id: "dark-cover", reason: "ambiguous_team" }],
    excluded_use_rounds: [ref(12)],
  })));
  expect(await screen.findByText("No player of this team was recorded in the rounds counted.")).toBeVisible();
  expect(within(panel()).getByRole("button", { name: "South" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("1 use left out because the player's team could not be confirmed (round 12).")).toBeVisible();
  expect(screen.getByText("Round 14 left out: no recording of what happened.")).toBeVisible();
});

it("says so when the uses cannot be loaded", async () => {
  await openUtilityTab(() => Response.json({ detail: "Invented failure." }, { status: 503 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Invented failure.");
});

it("counts every number of uses only over the rounds where it is known", async () => {
  // Cy smoked A Site in round 12. In round 13 there is no cast and no inventory, so round 13 is not known.
  const { user } = await openUtilityTab((query) => Response.json(query.get("side") === "defender" ? stats({
    filters: { side: "defender", part: null, team_id: null, player_id: null, ability: null },
    players: stats().players.map((player) => player.player_id === "cy" ? { ...player, rounds_without_inventory: [ref(12)] } : player),
    abilities: stats().abilities.map((row) => row.player_id !== "cy" ? row : {
      ...row, uses: [],
      overall: {
        ...row.overall, rounds_played: [ref(12)], rounds_used: [], rounds_unknown: [ref(12)], use_count: 0, parts: [],
        usual_time: null, uses_untimed: 0, places: [],
      },
    }),
  }) : withSmoke((row) => ({
    ...row,
    uses: smokes.slice(0, 1),
    overall: {
      ...row.overall, rounds_used: [ref(12)], rounds_unknown: [ref(13)], use_count: 1,
      usual_time: { from_seconds: 5, to_seconds: 5, covers: "all", uses_timed: 1, uses_in_range: 1 },
      places: [{ place: "A Site", status: "named", use_count: 1, rounds_used: [ref(12)] }],
    },
  }))));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  expect(within(panel()).getByRole("button", { name: "Dark Cover, used in 1 of 1 known round, 1 round not known" }))
    .toHaveTextContent("1 of 1 known");
  expect(screen.getByText(/^Cy used it in/)).toHaveTextContent(
    "Cy used it in 1 of 1 known attack round (round 13 not known), at 0:05 (1 of 1 timed use).",
  );
  const [aSite] = within(screen.getByRole("list", { name: "Where" })).getAllByRole("button");
  expect(aSite).toHaveTextContent("A Site1 of 1 known");
  expect(aSite).toHaveAccessibleName("A Site: cast from here in 1 of 1 known round, 1 use");

  // The only defense round has neither an inventory nor a cast: not known, never "0 of 1".
  await user.click(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Defense" }));
  const tile = await within(panel()).findByRole("button", { name: "Dark Cover, not known in 1 round: the inventory was not recorded" });
  expect(tile).toHaveTextContent(/^DCDark CoverENot known$/);
  expect(screen.getByText(/^Not known whether Cy used it/)).toHaveTextContent(/^Not known whether Cy used it in this defense round\.$/);
  expect(panel()).not.toHaveTextContent(/0 of 1/);
});

it("keeps the player and the ability on screen when a filter changes, and answers for them", async () => {
  // On defense Cy never smoked, but used the Paranoia; Dee, listed first, used a Boom Bot. Before any click the
  // panel shows Cy's Dark Cover, and a new filter must not swap either of them.
  const boomBot = { ...stats().abilities[0], team_id: "b", player_id: "dee", agent: "Raze", ability_id: "boom-bot",
    uses: [castAt(12, 30, 15, { x: 2000, y: 1000 }, "B Main", "dee", "boom-bot")] };
  const defense = stats({
    filters: { side: "defender", part: null, team_id: null, player_id: null, ability: null },
    abilities: [boomBot, ...stats().abilities.map((row) => row.player_id !== "cy" ? row : row.ability_id === "paranoia" ? {
      ...row, uses: [castAt(12, 30, 15, { x: 2000, y: 1000 }, "B Main", "cy", "paranoia")],
      overall: { ...row.overall, rounds_played: [ref(12)], rounds_used: [ref(12)], rounds_unknown: [], use_count: 1,
        places: [{ place: "B Main", status: "named" as const, use_count: 1, rounds_used: [ref(12)] }] },
    } : {
      ...row, uses: [],
      overall: { ...row.overall, rounds_played: [ref(12)], rounds_used: [], rounds_unknown: [], use_count: 0, parts: [],
        usual_time: null, uses_untimed: 0, places: [] },
    })],
  });
  const { user } = await openUtilityTab((query) => Response.json(query.get("side") === "defender" ? defense : stats()));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  await user.click(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Defense" }));
  expect(await screen.findByText(/^Cy used it in 0 of 1 defense round/)).toBeVisible();
  expect(screen.getByRole("heading", { name: "Omen Dark Cover" })).toBeVisible();
  expect(within(panel()).getByRole("button", { name: "Cy, Omen" })).toHaveAttribute("aria-pressed", "true");
  expect(within(panel()).getByRole("button", { name: /^Dark Cover, / })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("Not used in this defense round.")).toBeVisible();
  expect(marks()).toHaveLength(0);
});

it("says so when the ability picked has no record for the player in the next answer", async () => {
  const { user } = await openUtilityTab((query) => Response.json(query.get("side") === "defender"
    ? { ...onDefense, abilities: onDefense.abilities.filter((row) => row.ability_id !== "dark-cover") }
    : stats()));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  await user.click(within(screen.getByRole("group", { name: "Side" })).getByRole("button", { name: "Defense" }));
  expect(await screen.findByRole("heading", { name: "Omen Paranoia" })).toBeVisible();
  expect(screen.getByText("Dark Cover not here: Paranoia shown")).toBeVisible();
});

it("names an agent the feed gives only by its ID, and never shows the ID", async () => {
  const omenId = "8e253930-4c05-31dd-1b6c-968525494517";
  const unknownId = "00000000-1111-2222-3333-444444444444";
  await openUtilityTab(() => Response.json(stats({
    players: [
      ...stats().players.map((player) => player.player_id === "cy" ? { ...player, agent: omenId } : player),
      { team_id: "b", player_id: "ed", name: "Ed", agent: unknownId, rounds_without_inventory: [], missing: {} },
    ],
    abilities: stats().abilities.map((row) => row.player_id === "cy"
      ? { ...row, agent: omenId, uses: row.uses.map((use) => ({ ...use, agent: omenId })) } : row),
  })));
  expect(await screen.findByRole("heading", { name: "Omen Dark Cover" })).toBeVisible();
  expect(within(panel()).getByRole("button", { name: "Cy, Omen" })).toHaveAttribute("aria-pressed", "true");
  expect(within(panel()).getByRole("button", { name: "Ed, Agent unknown" })).toHaveTextContent(/^\?$/);
  // Not in any text, label or tooltip. A portrait's file is named by the ID, which no one reads.
  const shown = [document.body.textContent, ...[...document.querySelectorAll("[title], [aria-label]")]
    .flatMap((element) => [element.getAttribute("title"), element.getAttribute("aria-label")])].join(" ");
  expect(shown).not.toContain(omenId);
  expect(shown).not.toContain(unknownId);
});

/** A board of `side` pixels: the map measures itself with a ResizeObserver, which jsdom does not have. */
function boardOfSize(side: number) {
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe() {
      this.callback([{ contentRect: { width: side, height: side } } as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    disconnect() {}
  });
}

/** Where the list of a stack sits on the map, in map units. */
function listBounds(list: HTMLElement) {
  const object = list.closest("foreignObject")!;
  const [, x, y, unit] = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/.exec(object.parentElement!.getAttribute("transform")!)!.map(Number);
  const left = x + Number(object.getAttribute("x")) * unit;
  const top = y + Number(object.getAttribute("y")) * unit;
  return { left, top, right: left + Number(object.getAttribute("width")) * unit, bottom: top + Number(object.getAttribute("height")) * unit };
}

it.each([
  ["six uses 80% down", 6, 0.6, 0.8],
  ["twenty uses near the bottom right", 20, 0.95, 0.97],
  ["six uses near the top left", 6, 0.03, 0.03],
])("keeps the whole list of a stack on a 400px map: %s", async (_name, count, across, down) => {
  boardOfSize(400);
  const projection = mapProjection(getMapByName("Ascent")!, "attacker");
  const spot = projection.unproject({ x: across * MAP_SIZE, y: down * MAP_SIZE });
  const uses = Array.from({ length: count }, (_, i) => castAt(12, i + 10, i, spot, "A Site"));
  const { user } = await openUtilityTab(() => Response.json(withSmoke((row) => ({ ...row, uses }))));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  await user.click(within(screen.getByRole("region", { name: "Utility map" }))
    .getByRole("button", { name: `Dark Cover, ${count} uses here. Show them` }));
  const list = screen.getByRole("group", { name: `Dark Cover, ${count} uses here` });
  const bounds = listBounds(list);
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.top).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(MAP_SIZE);
  expect(bounds.bottom).toBeLessThanOrEqual(MAP_SIZE);
  // The mark that closes the list stays in sight.
  const mark = screen.getByRole("button", { name: `Dark Cover, ${count} uses here. Show them` }).closest("foreignObject")!;
  const [markLeft, markTop] = [Number(mark.getAttribute("x")), Number(mark.getAttribute("y"))];
  const apart = bounds.right <= markLeft || bounds.left >= markLeft + MARK_SIZE
    || bounds.bottom <= markTop || bounds.top >= markTop + MARK_SIZE;
  expect(apart).toBe(true);
  // A long list scrolls inside its box, so every use stays reachable.
  expect(within(list).getAllByRole("button")).toHaveLength(count);
  expect(list.style.maxHeight).toMatch(/px$/);
  expect(parseFloat(list.style.maxHeight)).toBeLessThanOrEqual(400);
});

it("draws the marks in the icon size the coach picks, and gathers the uses that larger marks would cover", async () => {
  // Invented: two uses 50 map units apart are two medium marks, and one large one.
  const { unproject } = mapProjection(getMapByName("Ascent")!, "attacker");
  const uses = [500, 550].map((x, i) => castAt(12 + i, 10, 0, unproject({ x, y: 500 }), "A Site"));
  const { user } = await openUtilityTab(() => Response.json(withSmoke((row) => ({ ...row, uses }))));
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  const placeOf = (mark: HTMLElement) =>
    ["x", "y", "width", "height"].map((name) => Number(mark.closest("foreignObject")!.getAttribute(name)));
  const around = (x: number, size: number) =>
    [x - size / 2, 500 - size / 2, size, size].map((number) => expect.closeTo(number, 5));
  expect(marks().map(placeOf)).toEqual([around(500, MARK_SIZE), around(550, MARK_SIZE)]);

  const appearance = await openSettings(user);
  await user.click(appearance.getByRole("button", { name: "Small" }));
  expect(marks().map(placeOf)).toEqual([around(500, MARK_SIZE * 22 / 30), around(550, MARK_SIZE * 22 / 30)]);

  await user.click(appearance.getByRole("button", { name: "Large" }));
  expect(marks()).toHaveLength(0);
  const stack = screen.getByRole("button", { name: "Dark Cover, 2 uses here. Show them" });
  const large = MARK_SIZE * 40 / 30;
  expect(placeOf(stack)).toEqual(around(500, large));
  // The list opens clear of the larger mark.
  await user.click(stack);
  expect(listBounds(screen.getByRole("group", { name: "Dark Cover, 2 uses here" })).left).toBeGreaterThan(500 + large / 2);

  // A smaller size takes the mark and its list away. When they come back, the focus stays on the setting.
  const sizes = within((await openSettings(user)).getByRole("group", { name: "Agent icons" }));
  await user.click(sizes.getByRole("button", { name: "Medium" }));
  expect(screen.queryByRole("group", { name: "Dark Cover, 2 uses here" })).toBeNull();
  await user.click(sizes.getByRole("button", { name: "Large" }));
  expect(screen.getByRole("group", { name: "Dark Cover, 2 uses here" })).toBeVisible();
  expect(sizes.getByRole("button", { name: "Large" })).toHaveFocus();
});

it("has no view of combinations or set throws anywhere in the review", async () => {
  const { user } = await openUtilityTab();
  await screen.findByRole("heading", { name: "Omen Dark Cover" });
  for (const tab of ["Replay", "Utility", "Stats", "Heatmap"]) {
    await user.click(screen.getByRole("tab", { name: tab }));
    expect(document.body.textContent).not.toMatch(/lineup|line-up|combo/i);
  }
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  expect(await screen.findByRole("region", { name: "Evaluation" })).toBeVisible();
  expect(document.body.textContent).not.toMatch(/lineup|line-up|combo/i);
});

// As on the board (Lineups): the faces open the panel, the team is two logo tiles at the end of their row, and the
// side and part of the round come after the abilities.
it("opens with the faces, the team tiles beside them, then the abilities and the filters", async () => {
  await openUtilityTab();
  const view = within(panel());
  const south = await view.findByRole("button", { name: "South" });
  expect(south).toHaveAttribute("title", "South");
  expect(south).toHaveTextContent("S");
  const faces = await view.findByRole("group", { name: "Players" });
  const teams = view.getByRole("group", { name: "Team" });
  expect(faces.closest(".utility-who")).toBe(teams.closest(".utility-who"));
  const order = [faces, view.getByRole("group", { name: "Abilities" }), view.getByRole("group", { name: "Side" }),
    view.getByRole("group", { name: "Part of the round" })];
  for (const [index, group] of order.slice(1).entries()) {
    expect(order[index].compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(panel().firstElementChild?.firstElementChild).toBe(faces.closest(".utility-who"));
});

it("shows a team's logo on its Utility button, and the initials of a team without one", async () => {
  const [north, south] = detail.game.teams;
  await openUtilityTab(undefined, { ...detail, game: { ...detail.game, teams: [{ ...north, name: "Cloud9" }, south] } });
  const teams = within(panel()).getByRole("group", { name: "Team" });
  expect(within(teams).getByRole("button", { name: "Cloud9" }).querySelector("img.team-logo"))
    .toHaveAttribute("src", "/logos/cloud9.png");
  expect(within(teams).getByRole("button", { name: "South" }).querySelector(".review-monogram")).toHaveTextContent("S");
});

it("shows Toxic Screen direction from the supplement only at casts with recorded aim", async () => {
  const answer = stats();
  for (const player of answer.players) if (player.player_id === "cy") player.agent = "Viper";
  answer.abilities = answer.abilities.filter(row => row.ability_id === "dark-cover").map(row => ({
    ...row, agent: "Viper", ability_id: "toxic-screen",
    uses: row.uses.map((use, i) => ({
      ...use, ability_id: "toxic-screen", agent: "Viper", screen_deploy: i === 0,
      cast_direction: i === 0 ? { x: 0, y: 1 } : null,
      position_source: i === 0 ? "supplement" : use.position_source,
    })),
  }));
  await openUtilityTab(() => Response.json(answer));
  expect(await screen.findByRole("img", { name: "Toxic Screen cast direction and longest possible reach, estimated" })).toBeVisible();
  expect(screen.getByText(/where the wall ended is not in the data/)).toBeVisible();
  expect(marks()).toHaveLength(2);
});

it("keeps the mark for a switch-on with recorded aim but draws no new wall", async () => {
  const answer = stats();
  for (const player of answer.players) if (player.player_id === "cy") player.agent = "Viper";
  answer.abilities = answer.abilities.filter(row => row.ability_id === "dark-cover").map(row => ({
    ...row, agent: "Viper", ability_id: "toxic-screen",
    uses: [{ ...smokes[0], ability_id: "toxic-screen", agent: "Viper", screen_deploy: false,
      cast_direction: { x: 0, y: 1 }, position_source: "supplement" }],
  }));
  await openUtilityTab(() => Response.json(answer));
  expect(await screen.findByRole("button", { name: /Toxic Screen, round 12/ })).toBeVisible();
  expect(screen.queryByRole("img", { name: /Toxic Screen cast direction/ })).toBeNull();
  expect(screen.queryByText(/Green arrows/)).toBeNull();
});
