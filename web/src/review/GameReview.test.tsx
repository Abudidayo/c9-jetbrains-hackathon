import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { createMemoryRouter, type InitialEntry, MemoryRouter, Route, RouterProvider, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { personLeft } from "../api/client";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { getMapByName } from "../map";
import { MAP_SIZE, mapProjection } from "../map/projection";
import * as mapFloor from "../map/useMapFloor";
import { StillDrawings } from "./draw/CoachDrawings";
import type { Drawing } from "./draw/drawings";
import { drawingsIn } from "./snapshot/snapshotView";
import { GameReview } from "./GameReview";
import { chooseDrawing, expectRound, openMapKey, openRounds, pickRound, roundButton } from "./roundPlayer.testing";

// Invented, partial practice game with one recorded round on each side of half-time.
const detail = {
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
    teams: ["a", "b"].map((team_id) => ({
      team_id, side: (team_id === "a") === (number === 12) ? "attack" : "defense",
      credits: null, loadout_value: null, missing: {},
    })),
    missing: {},
  })),
  missing: {},
} satisfies components["schemas"]["GameDetail"];

afterEach(() => {
  cleanup();
  // The coach's look is remembered in the browser. Each test starts from the default.
  localStorage.clear();
  // A question still being typed to little homie stays in the page for the same person. The next test is someone else.
  personLeft();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const gamePath = `/games/${encodeURIComponent(inventedGame.id)}`;

function emptyTimeline(number: number) {
  return Response.json({
    game_id: inventedGame.id, round_number: number, players: [], events: [], missing: {}, alive: [], star_uses: [],
  } satisfies components["schemas"]["Timeline"]);
}

const noAnswerMessage = "I couldn't find an answer in this game.";

function openReview(
  response: Response,
  myTeam = Response.json({ detail: "No saved work here yet." }, { status: 404 }),
  loadRound: (number: number) => Response | Promise<Response> = emptyTimeline,
  work: (options?: RequestInit) => Response | Promise<Response> = noDrawings,
  strict = false,
  questions: (options?: RequestInit) => Response | Promise<Response> = noDrawings,
) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    if (url === `/api${gamePath}`) return strict ? response.clone() : response;
    if (url === `/api${gamePath}/ask`) return Response.json({ status: "no_answer", left_out: false, message: noAnswerMessage });
    if (url === "/api/work/my-team") return strict ? myTeam.clone() : myTeam;
    if (url === `/api/work${gamePath}/drawings`) return work(options);
    if (url === `/api/work${gamePath}/questions`) return questions(options);
    if (url === `/api/work${gamePath}/evaluation`) return noDrawings();
    if (url.startsWith(`/api${gamePath}/rounds/`)) return loadRound(Number(url.split("/").at(-1)));
    throw new Error(`Unexpected URL: ${url}`);
  }));
  const review = (
    <MemoryRouter initialEntries={[`/library${gamePath}`]}>
      <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
    </MemoryRouter>
  );
  render(strict ? <StrictMode>{review}</StrictMode> : review);
  return userEvent.setup();
}

it("shows the teams in game order around their labelled score", async () => {
  openReview(Response.json(detail));
  const heading = await screen.findByRole("heading", { level: 1 });
  expect(heading).toHaveAccessibleName("North Rounds won 13 - 4 South");
  expect(within(heading).getByText("Rounds won")).toBeVisible();
});

it("shows the missing-records reason alongside selectable rounds", async () => {
  const reason = "A file listed for this game is missing from its folder.";
  openReview(Response.json({ ...detail, missing: { rounds: reason } }));

  const player = within(await screen.findByRole("region", { name: "Round player" }));
  expectRound(12);
  expect(player.getByText("Some rounds missing")).toHaveAttribute("title", reason);
});

it("says the reply can't be read when the game details have no list of what is missing", async () => {
  openReview(Response.json({ ...detail, missing: undefined }));

  expect(await screen.findByRole("alert")).toHaveTextContent("The match service returned an unreadable response.");
  expect(screen.queryByRole("region", { name: "Round player" })).toBeNull();
});

it.each([
  { kind: "a null round", body: { ...detail, rounds: [null] } },
  { kind: "a text round number", body: { ...detail, rounds: [{ ...detail.rounds[0], number: "1" }] } },
  { kind: "a team with invalid credits", body: {
    ...detail, rounds: [{ ...detail.rounds[0], teams: [
      { team_id: "a", credits: "400", loadout_value: null, side: null, missing: {} },
    ] }],
  } },
  { kind: "an invalid round score", body: {
    ...detail, rounds: [{ ...detail.rounds[0], score_after: [{ team_id: "a", rounds_won: "1" }] }],
  } },
  { kind: "an invalid entry in the missing map", body: { ...detail, missing: { unrelated: 7 } } },
  { kind: "an invalid game date", body: { ...detail, game: { ...detail.game, started_at: "unknown" } } },
  { kind: "an invalid round start date", body: { ...detail, rounds: [{ ...detail.rounds[0], started_at: "unknown" }] } },
  { kind: "an invalid round end date", body: { ...detail, rounds: [{ ...detail.rounds[0], ended_at: "unknown" }] } },
  { kind: "a game without a source", body: { ...detail, game: { ...detail.game, source: undefined } } },
])("rejects game details with $kind before showing Review", async ({ body }) => {
  openReview(Response.json(body));

  expect(await screen.findByRole("alert")).toHaveTextContent("The match service returned an unreadable response.");
  expect(screen.queryByRole("region", { name: "Round player" })).toBeNull();
});

it("keeps map, date and round count out of the scoreline", async () => {
  openReview(Response.json({ ...detail, game: { ...detail.game, map: "Ascent", started_at: "2030-01-02T00:00:00Z" } }));
  const header = await screen.findByRole("banner");
  expect(within(header).getByRole("heading")).toHaveTextContent("Rounds won");
  expect(header).not.toHaveTextContent(/Ascent|2030|rounds? recorded/i);
  expect(header.querySelector("time")).toBeNull();
});

it("shows the full team names in the review header, with the tournament and stage one hover away", async () => {
  const event = "Invented Winter Invitational";
  const stage = "Upper Bracket Quarter-finals";
  const first = "Northern Lights Competitive Gaming Club";
  const second = "Southern Cross International Esports Academy";
  openReview(Response.json({
    ...detail,
    game: {
      ...detail.game,
      event,
      stage,
      teams: [{ ...detail.game.teams[0], name: first }, { ...detail.game.teams[1], name: second }],
      missing: {},
    },
  }));

  const heading = await screen.findByRole("heading", { level: 1, name: `${first} Rounds won 13 - 4 ${second}` });
  expect(within(heading).getByText(first)).toBeVisible();
  expect(within(heading).getByText(second)).toBeVisible();
  // The bar shortens long names to fit, so each one is given in full on hover.
  expect(within(heading).getByText(first)).toHaveAttribute("title", first);
  expect(within(heading).getByText(second)).toHaveAttribute("title", second);
  // The tournament and stage remain available on hover.
  const header = within(screen.getByRole("banner"));
  expect(header.queryByText(event)).not.toBeInTheDocument();
  expect(header.queryByText(stage)).not.toBeInTheDocument();
  expect(heading).toHaveAttribute("title", `${event}, ${stage}`);
  expect(within(heading).getByText("13").parentElement).toHaveAttribute("title", expect.stringContaining(`${event}, ${stage}`));
  // No tag beside the score: the sample site says it is invented elsewhere.
  expect(header.queryByText("Invented game")).not.toBeInTheDocument();
});

it("says on the scoreline when the tournament and stage are missing", async () => {
  openReview(Response.json({ ...detail, game: { ...detail.game, event: null, stage: null } }));

  const heading = await screen.findByRole("heading", { level: 1 });
  expect(heading).toHaveAttribute("title", "Tournament unavailable, Stage unavailable");
  expect(within(screen.getByRole("banner")).queryByText("Tournament unavailable")).not.toBeInTheDocument();
});

it("shows the selected round at the shared time, with the review's team colours", async () => {
  const rounds = detail.rounds.map(round => ({
    ...round,
    started_at: `2030-01-01T${round.number}:00:00.123456+02:00`,
    ended_at: `2030-01-01T${round.number}:01:30.123456+02:00`,
  }));
  const loadRound = vi.fn((number: number) => {
    const start = `2030-01-01T${number - 2}:00:`;
    const player = {
      player_id: "lark", name: "Lark", agent: "Sage", team_id: "b", position: { x: 100, y: 200 },
      at: `${start}00.123456Z`, previous_event_at: null, alive: true, weapon: null, abilities: [], missing: {},
    };
    return Response.json({
      game_id: inventedGame.id, round_number: number, events: [], missing: {},
      players: number === 12 ? [
        player,
        { ...player, player_id: "fern", name: "Fern", team_id: "a" },
        { ...player, at: `${start}05.123456Z`, alive: false },
      ] : [{ ...player, player_id: "reed", name: "Reed" }],
      alive: [], star_uses: [],
    } satisfies components["schemas"]["Timeline"]);
  });
  const user = openReview(Response.json({ ...detail, rounds }), Response.json({ team_id: "b" }), loadRound);
  const map = within(await screen.findByRole("figure", { name: "Ascent round map" }));
  expect(await map.findByRole("button", { name: /Lark/ })).toHaveAttribute("data-team", "coach");
  expect(map.getByRole("button", { name: /Fern/ })).toHaveAttribute("data-team", "opponent");
  expect(map.getByRole("button", { name: /Lark/ })).toHaveAttribute("data-dead", "false");
  fireEvent.change(screen.getByRole("slider", { name: "Time in round" }), { target: { value: 5 } });
  expect(map.getByRole("button", { name: /Lark/ })).toHaveAttribute("data-dead", "true");
  expect(loadRound.mock.calls).toEqual([[12]]);

  await pickRound(user, "Round 13, North");
  expect(await screen.findByRole("button", { name: /Reed/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /Lark/ })).not.toBeInTheDocument();
  expect(loadRound.mock.calls).toEqual([[12], [13]]);
});

it("explains loading, a failed round request and a round without positions", async () => {
  let finishRequest!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { finishRequest = resolve; });
  const user = openReview(Response.json(detail), undefined, (number) => number === 12 ? pending : emptyTimeline(number));
  expect(await screen.findByText("Loading round 12...")).toBeVisible();
  const roster = within(screen.getByRole("complementary", { name: "Round details" }));
  expect(roster.getByText("Loading players for North...")).toBeInTheDocument();
  expect(roster.getByText("Loading players for South...")).toBeInTheDocument();
  finishRequest(Response.json({ detail: "Round not found." }, { status: 404 }));
  expect(await roster.findByRole("alert")).toHaveTextContent("Round 12 didn't load.");
  expect(roster.queryByText("Players not recorded")).not.toBeInTheDocument();
  expect(screen.queryByText("Loading round 12...")).not.toBeInTheDocument();
  expect(roster.queryByRole("status")).not.toBeInTheDocument();
  await pickRound(user, "Round 13, North");
  expect(await screen.findByText("No positions recorded")).toBeVisible();
  expect(roster.getByText("Players not recorded")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  // With nobody on the map there are no colours to explain.
  expect(screen.queryByText(/^Teal: /)).not.toBeInTheDocument();
});

it("distinguishes a round with only null positions from one with a later recorded position", async () => {
  const user = openReview(Response.json(detail), undefined, (number) => {
    const player = {
      player_id: "lark", name: "Lark", team_id: "b", agent: "Sage", alive: true, weapon: null, abilities: [],
      at: `2030-01-01T${number}:00:02Z`, previous_event_at: null, position: null, missing: { position: "No coordinates recorded." },
    };
    return Response.json({
      game_id: inventedGame.id, round_number: number, events: [], missing: {},
      players: [player, {
        ...player, at: `2030-01-01T${number}:00:08Z`,
        ...(number === 13 && { position: { x: 100, y: 200 }, missing: {} }),
      }],
      alive: [], star_uses: [],
    } satisfies components["schemas"]["Timeline"]);
  });
  const replay = within(await screen.findByRole("region", { name: "Replay map" }));
  const clock = screen.getByRole("slider", { name: "Time in round" });
  expect(await replay.findByText("No positions recorded")).toBeVisible();
  expect(replay.queryByText("No positions yet")).not.toBeInTheDocument();
  fireEvent.change(clock, { target: { value: 8 } });
  expect(replay.getByText("No positions recorded")).toBeVisible();
  expect(replay.queryByText("No positions yet")).not.toBeInTheDocument();

  await pickRound(user, "Round 13, North");
  expect(await replay.findByText("No positions yet")).toBeVisible();
  expect(replay.queryByText("No positions recorded")).not.toBeInTheDocument();
  fireEvent.change(clock, { target: { value: 8 } });
  expect(replay.getByRole("button", { name: /Lark/ })).toBeVisible();
  expect(replay.queryByText("No positions yet")).not.toBeInTheDocument();
});

it("heads each team with the service's count of who is alive, which follows the clock", async () => {
  openReview(Response.json(detail), undefined, (number) => {
    const at = (second: number) => `2030-01-01T${number}:00:0${second}Z`;
    const counted = "the team's players the Replay shows at this moment" as const;
    const count = (second: number, alive: number | null): components["schemas"]["TeamAlive"] => ({
      at: at(second), team_id: "b", players: 2, alive, counted_over: counted,
      missing: alive === null ? { alive: "The record doesn't say whether one of these players was alive." } : {},
    });
    return Response.json({
      game_id: inventedGame.id, round_number: number, events: [], missing: {}, players: [],
      alive: [count(2, 2), count(5, 1), count(8, null)], star_uses: [],
    } satisfies components["schemas"]["Timeline"]);
  });
  const roster = within(await screen.findByRole("complementary", { name: "Round details" }));
  const clock = screen.getByRole("slider", { name: "Time in round" });
  const south = () => roster.getByRole("heading", { level: 3, name: /South/ }).parentElement!;
  fireEvent.change(clock, { target: { value: 3 } });
  expect(await within(south()).findByText("2 of 2 alive")).toBeVisible();
  fireEvent.change(clock, { target: { value: 6 } });
  expect(within(south()).getByText("1 of 2 alive")).toBeVisible();
  fireEvent.change(clock, { target: { value: 9 } });
  expect(within(south()).getByText("? of 2 alive")).toBeVisible();
  fireEvent.change(clock, { target: { value: 4 } });
  expect(within(south()).getByText("2 of 2 alive")).toBeVisible();
});

it.each([
  ["05.800000", "05.900000", "05.900001", "0:05 of 0:05"],
  ["00.000001", "00.000001", "00.000002", "0:00 of 0:00"],
])("reaches the last position at %s and stops at the recorded end", async (last, end, after, label) => {
  const at = (second: string) => `2030-01-01T12:00:${second}Z`;
  const player = {
    player_id: "lark", name: "Lark", agent: "Sage", team_id: "b", position: { x: 100, y: 200 },
    at: at(last), previous_event_at: null, alive: true, weapon: null, abilities: [], missing: {},
  };
  openReview(Response.json({
    ...detail, rounds: [{ ...detail.rounds[0], started_at: at("00"), ended_at: at(end) }],
  }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, players: [player, { ...player, at: at(after), alive: false }],
    events: [], missing: {},
    alive: [], star_uses: [],
  } satisfies components["schemas"]["Timeline"]));

  const map = within(await screen.findByRole("figure", { name: "Ascent round map" }));
  expect(map.queryByRole("button", { name: /Lark/ })).not.toBeInTheDocument();
  const clock = screen.getByRole<HTMLInputElement>("slider", { name: "Time in round" });
  fireEvent.change(clock, { target: { value: clock.max } });
  expect(await map.findByRole("button", { name: /Lark/ })).toHaveAttribute("data-dead", "false");
  expect(clock).toHaveAttribute("aria-valuetext", label);
});

it.each([{ players: null }, { players: [] }, { players: [{
  player_id: "lark", name: "Lark", team_id: "b", agent: "Sage", at: detail.rounds[0].started_at,
  previous_event_at: null, alive: true, position: null, weapon: null, abilities: [], missing: { position: "No position recorded." },
}] }])("reports missing positions alongside the other missing replay data (%#)", async ({ players }) => {
  openReview(Response.json({
    ...detail, game: { ...detail.game, teams: [], map: null },
    rounds: [{ ...detail.rounds[0], started_at: null }],
  }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, players, events: [], missing: {},
  }));
  const replay = within(await screen.findByRole("region", { name: "Replay map" }));
  expect(await replay.findByText("Round start not recorded")).toBeVisible();
  expect(replay.getByText("No positions recorded")).toBeVisible();
  expect(replay.getByText("Teams not recorded")).toBeVisible();
  expect(replay.getByText("Map not recorded")).toBeVisible();
  // With no map there is nothing to change the look of.
  expect(replay.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
});

it("keeps the chosen round and time across every view, including keyboard navigation", async () => {
  const user = openReview(Response.json(detail));
  await waitFor(() => expectRound(12));
  const rounds = await openRounds(user);
  const first = rounds.getByRole("radio", { name: "Round 12, North" });
  const next = rounds.getByRole("radio", { name: "Round 13, North" });
  expect(first).toBeChecked();
  await waitFor(() => expect(first.parentElement).toHaveAttribute("data-team", "coach"));
  expect(next.parentElement).toHaveAttribute("data-team", "coach");
  // Round 12 ends the first half and round 13 starts the second. Each half names the side the coach's team played.
  expect(rounds.getByRole("group", { name: "North on attack" })).toContainElement(first);
  expect(rounds.getByRole("group", { name: "North on defense" })).toContainElement(next);
  const clock = scrubber();
  fireEvent.change(clock, { target: { value: 10 } });

  // The arrow keys go through the rounds and leave the pop-up open; Esc closes it back to its button.
  first.focus();
  await user.keyboard("{ArrowRight}");
  expect(next).toHaveFocus();
  expect(next).toBeChecked();
  expectRound(13);
  expect(clock).toHaveValue("0");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Rounds" })).not.toBeInTheDocument();
  expect(roundButton()).toHaveFocus();
  fireEvent.change(clock, { target: { value: 42 } });

  screen.getByRole("tab", { name: "Replay" }).focus();
  for (const [key, name] of [["ArrowRight", "Utility"], ["ArrowRight", "Heatmap"], ["ArrowRight", "Stats"], ["Home", "Replay"]]) {
    await user.keyboard(`{${key}}`);
    expect(screen.getByRole("tab", { name, selected: true })).toHaveFocus();
    // The round player names the round on every view. Utility, Stats and Heatmap show their numbers in the side
    // panel, so only the Replay heads the panel with the round too.
    expectRound(13);
    const panel = screen.getByRole("tabpanel", { name });
    if (name === "Replay") expect(within(panel).getByRole("heading", { name: /^Round 13\b/ })).toBeVisible();
    expect(within(panel).getByRole("region", { name: name === "Heatmap" ? "Heat map" : `${name} map` })).toBeVisible();
    expect(clock).toHaveValue("42");
  }
});

function mockFrames() {
  vi.useFakeTimers({ toFake: ["performance"] });
  const queue = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    queue.set(++id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => queue.delete(id));
  return async (elapsed = 0) => {
    await act(async () => {
      vi.advanceTimersByTime(elapsed);
      const callbacks = [...queue.values()];
      queue.clear();
      for (const callback of callbacks) callback(performance.now());
    });
  };
}

function scrubber() {
  return screen.getByRole<HTMLInputElement>("slider", { name: "Time in round" });
}

/** The line in the round's details that says who attacked and who won, and how. */
const roundLine = () => screen.getByRole("complementary", { name: "Round details" }).querySelector(".review-roster-line");

function playbackButton(name: "Play" | "Pause") {
  return screen.getByRole("button", { name });
}

async function waitForTimeline() {
  await within(await screen.findByRole("region", { name: "Replay map" })).findByText("No positions recorded");
}

it("plays at normal speed, faster with fast forward, and pauses while dragging or on Pause", async () => {
  openReview(Response.json(detail));
  await screen.findByRole("tabpanel");
  await waitForTimeline();
  const frame = mockFrames();
  const slider = scrubber();
  const fast = screen.getByRole("button", { name: /^Fast forward/ });
  expect(fast).toHaveAccessibleName("Fast forward");
  expect(fast).toHaveAttribute("aria-pressed", "false");
  expect(slider).toHaveValue("0");
  fireEvent.click(playbackButton("Play"));
  await frame();
  await frame(50);
  expect(slider).toHaveValue("0.05");
  expect(slider).toHaveAttribute("aria-valuetext", "0:00 of 1:30");

  fireEvent.pointerDown(slider, { button: 0, pointerId: 1 });
  fireEvent.change(slider, { target: { value: "2.25" } });
  await frame(1000);
  expect(slider).toHaveValue("2.25");
  expect(playbackButton("Pause")).toBeVisible();
  fireEvent.pointerUp(window, { pointerId: 1 });
  await frame();
  await frame(50);
  expect(slider).toHaveValue("2.3");
  fireEvent.click(playbackButton("Pause"));
  await frame(300);
  expect(slider).toHaveValue("2.3");

  // Fast forward goes to 2x, then 4x, then back to normal.
  for (const [name, pressed] of [["Fast forward, 2x", "true"], ["Fast forward, 4x", "true"], ["Fast forward", "false"],
    ["Fast forward, 2x", "true"]]) {
    fireEvent.click(fast);
    expect(fast).toHaveAccessibleName(name);
    expect(fast).toHaveAttribute("aria-pressed", pressed);
  }
  fireEvent.click(playbackButton("Play"));
  await frame();
  await frame(50);
  expect(slider).toHaveValue("2.4");
});

it("plays at 4x on slow frames and caps real time before multiplying the speed", async () => {
  openReview(Response.json(detail));
  await waitForTimeline();
  const frame = mockFrames();
  const fast = screen.getByRole("button", { name: /^Fast forward/ });
  fireEvent.click(fast);
  fireEvent.click(fast);
  fireEvent.click(playbackButton("Play"));

  await frame();
  await frame(100);
  expect(scrubber()).toHaveValue("0.4");
  await frame(1000);
  expect(scrubber()).toHaveValue("1.4");
});

it("plays in slow motion from the settings, and fast forward takes it back out of slow motion", async () => {
  const user = openReview(Response.json(detail));
  await waitForTimeline();
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const slow = within(screen.getByRole("dialog", { name: "Settings" })).getByRole("switch", { name: "Slow motion" });
  expect(slow).toHaveAttribute("aria-checked", "false");
  await user.click(slow);
  expect(slow).toHaveAttribute("aria-checked", "true");
  // Said once to a screen reader, as the button shows no speed.
  expect(screen.getByRole("region", { name: "Round player" }).querySelector("[aria-live]")).toHaveTextContent("Slow motion");
  await user.keyboard("{Escape}");
  const frame = mockFrames();
  fireEvent.click(playbackButton("Play"));
  await frame();
  await frame(100);
  expect(scrubber()).toHaveValue("0.05");

  fireEvent.click(screen.getByRole("button", { name: /^Fast forward/ }));
  expect(screen.getByRole("button", { name: /^Fast forward/ })).toHaveAccessibleName("Fast forward, 2x");
  await frame();
  await frame(100);
  expect(scrubber()).toHaveValue("0.25");
});

it("shows the end of a round, keeps playing from zero in the next, and stops at the last end", async () => {
  const rounds = detail.rounds.map((round, index) => ({
    ...round, number: index + 1, ended_at: round.started_at.replace(":00Z", ":01Z"),
  }));
  const load = vi.fn(emptyTimeline);
  openReview(Response.json({ ...detail, rounds }), undefined, load);
  await waitFor(() => expectRound(1));
  await waitForTimeline();
  const frame = mockFrames();
  fireEvent.click(playbackButton("Play"));
  await frame();
  for (let step = 0; step < 4; step++) await frame(250);
  expectRound(1);
  expect(scrubber()).toHaveValue("1");
  await frame(20);
  expectRound(2);
  expect(scrubber()).toHaveValue("0");
  expect(playbackButton("Pause")).toBeVisible();
  expect(load.mock.calls).toEqual([[1], [2]]);
  await frame();
  for (let step = 0; step < 4; step++) await frame(250);
  expectRound(2);
  expect(scrubber()).toHaveValue("1");
  expect(playbackButton("Play")).toBeVisible();
  await frame(250);
  expect(scrubber()).toHaveValue("1");
});

it("stops at a round whose timeline fails to load instead of playing on into the next round", async () => {
  const rounds = [1, 2, 3].map(number => ({
    ...detail.rounds[0], number, started_at: `2030-01-01T1${number}:00:00Z`, ended_at: `2030-01-01T1${number}:00:01Z`,
  }));
  const unavailable = () => Response.json({ detail: "The match data can't be read right now." }, { status: 503 });
  openReview(Response.json({ ...detail, rounds }), undefined, number => number === 2 ? unavailable() : emptyTimeline(number));
  await waitFor(() => expectRound(1));
  await waitForTimeline();
  const frame = mockFrames();
  fireEvent.click(playbackButton("Play"));
  await frame();
  for (let step = 0; step < 5; step++) await frame(250);
  expectRound(2);

  expect(await screen.findByRole("alert")).toHaveTextContent("Round 2 didn't load.");
  expect(playbackButton("Play")).toBeDisabled();
  for (let step = 0; step < 8; step++) await frame(250);
  expectRound(2);
  expect(scrubber()).toHaveValue("0");
});

it("goes to the start of the previous or next round with [ and ], and stays put at each end", async () => {
  const user = openReview(Response.json(detail));
  await waitForTimeline();
  // The player's buttons beside the round do the same, and say their keys.
  const previous = screen.getByRole("button", { name: "Previous round" });
  const next = screen.getByRole("button", { name: "Next round" });
  expect(previous).toHaveAttribute("aria-keyshortcuts", "[");
  expect(next).toHaveAttribute("aria-keyshortcuts", "]");
  await user.keyboard("[[");
  expectRound(12);
  expect(previous).toBeDisabled();
  fireEvent.change(scrubber(), { target: { value: "3.25" } });
  await user.keyboard("]");
  expectRound(13);
  expect(scrubber()).toHaveValue("0");
  await user.keyboard("]");
  expectRound(13);
  expect(next).toBeDisabled();
  fireEvent.change(scrubber(), { target: { value: "7.5" } });
  await user.click(previous);
  expectRound(12);
  expect(scrubber()).toHaveValue("0");
});

it("keeps Replay shortcuts when the focused slider is removed", async () => {
  // Invented second round with no recorded end.
  const [first, second] = detail.rounds;
  const user = openReview(Response.json({ ...detail, rounds: [first, { ...second, ended_at: null }] }));
  const panel = await screen.findByRole("tabpanel", { name: "Replay" });
  const slider = scrubber();
  slider.focus();
  expect(slider).toHaveFocus();

  await user.keyboard("]");
  expect(screen.getByText("Round time missing")).toBeVisible();
  expect(panel).toHaveFocus();
  await user.keyboard("[[");
  expectRound(12);
  await waitForTimeline();
});

it("uses Replay shortcuts when nothing has focus", async () => {
  const user = openReview(Response.json(detail));
  await waitForTimeline();
  mockFrames();

  expect(document.body).toHaveFocus();
  await user.keyboard(" ");
  expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
  await user.keyboard("{ArrowRight}");
  expect(scrubber()).toHaveValue("1");
});

it("uses drawing and playback shortcuts from the body", async () => {
  const user = openReview(Response.json(detail));
  await waitForTimeline();
  const pen = screen.getByRole("button", { name: "Pen" });
  await waitFor(() => expect(pen).toBeEnabled());

  expect(document.body).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(scrubber()).toHaveValue("1");
  expect(pen).toHaveAttribute("aria-pressed", "false");
  await user.keyboard("p");
  expect(pen).toHaveAttribute("aria-pressed", "true");
});

it("uses Replay shortcuts from the panel and strip and keeps the scrubber's own steps", async () => {
  const user = openReview(Response.json(detail));
  const panel = await screen.findByRole("tabpanel");
  await waitForTimeline();
  mockFrames();
  panel.focus();
  expect(playbackButton("Play")).toBeVisible();
  fireEvent.keyDown(panel, { key: " " });
  expect(playbackButton("Pause")).toBeVisible();
  // Holding Space plays once and doesn't scroll the page.
  expect(fireEvent.keyDown(panel, { key: " ", repeat: true })).toBe(false);
  expect(playbackButton("Pause")).toBeVisible();
  fireEvent.keyDown(panel, { key: " " });
  expect(playbackButton("Play")).toBeVisible();

  const slider = scrubber();
  for (const [key, shiftKey, value] of [
    ["ArrowRight", false, "1"], ["ArrowRight", true, "6"], ["ArrowLeft", false, "5"], ["ArrowLeft", true, "0"],
  ] as const) {
    fireEvent.keyDown(panel, { key, shiftKey });
    expect(slider).toHaveValue(value);
  }
  for (const modifier of [{ altKey: true }, { metaKey: true }, { ctrlKey: true }]) {
    fireEvent.keyDown(panel, { key: "ArrowRight", ...modifier });
    expect(slider).toHaveValue("0");
  }

  const speed = screen.getByRole("button", { name: /^Fast forward/ });
  fireEvent.keyDown(speed, { key: "]" });
  expectRound(13);
  fireEvent.keyDown(speed, { key: "ArrowRight" });
  expect(slider).toHaveValue("1");
  fireEvent.keyDown(panel, { key: "[" });
  expectRound(12);
  expect(slider).toHaveValue("0");
  for (const [key, value] of [
    ["ArrowRight", "1"], ["ArrowUp", "2"], ["PageUp", "12"], ["ArrowLeft", "11"], ["ArrowDown", "10"],
    ["PageDown", "0"], ["End", "90"], ["Home", "0"],
  ]) {
    fireEvent.keyDown(slider, { key });
    expect(slider).toHaveValue(value);
  }
  fireEvent.keyDown(slider, { key: " " });
  expect(playbackButton("Pause")).toBeVisible();
  fireEvent.keyDown(slider, { key: " " });
  expect(playbackButton("Play")).toBeVisible();

  const play = playbackButton("Play");
  play.focus();
  await user.keyboard(" ");
  expect(playbackButton("Pause")).toBe(play);
  await user.keyboard(" ");
  expect(playbackButton("Play")).toBe(play);
  // Space on any other focused button presses that button.
  speed.focus();
  await user.keyboard(" ");
  expect(speed).toHaveAccessibleName("Fast forward, 2x");
  expect(playbackButton("Play")).toBe(play);
});

it("switches rounds and steps five seconds from the focused slider after a drag", async () => {
  const user = openReview(Response.json(detail));
  await screen.findByRole("tabpanel");
  await waitForTimeline();
  const slider = scrubber();

  await user.pointer({ keys: "[MouseLeft>]", target: slider });
  fireEvent.change(slider, { target: { value: "12" } });
  await user.pointer("[/MouseLeft]");
  expect(slider).toHaveFocus();
  expect(slider).toHaveValue("12");

  await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
  expect(slider).toHaveValue("17");
  await user.keyboard("]");
  expectRound(13);
  expect(slider).toHaveFocus();
  await user.keyboard("[[");
  expectRound(12);
  expect(slider).toHaveValue("0");
  await waitForTimeline();
});

it("takes the drawing shortcuts from the time slider after a drag, a chosen round and the Replay tab", async () => {
  const { tools, user } = await openEditor();
  const pressed = (name: string) => expect(tools.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
  const slider = scrubber();
  await user.pointer({ keys: "[MouseLeft>]", target: slider });
  fireEvent.change(slider, { target: { value: "12" } });
  await user.pointer("[/MouseLeft]");
  expect(slider).toHaveFocus();
  await user.keyboard("p");
  pressed("Pen");
  expect(slider).toHaveFocus();
  expect(slider).toHaveValue("12");

  // A round picked in the pop-up closes it, and the focus goes back to the review.
  await pickRound(user, "Round 13, North");
  expect(screen.getByRole("tabpanel", { name: "Replay" })).toHaveFocus();
  await user.keyboard("e");
  pressed("Erase");
  expectRound(13);

  const replay = screen.getByRole("tab", { name: "Replay" });
  replay.focus();
  await user.keyboard("t");
  pressed("Text");
  expect(replay).toHaveFocus();
  expect(replay).toHaveAttribute("aria-selected", "true");
});

it("takes the drawing shortcuts from the same places on the other tabs with a map, and leaves playback to Replay", async () => {
  const { user } = await openEditor();
  const pressed = (name: string) =>
    expect(screen.getByRole("button", { name, pressed: true })).toHaveAttribute("data-tool", name);
  for (const name of ["Utility", "Stats", "Heatmap"]) {
    const tab = screen.getByRole("tab", { name });
    await user.click(tab);
    expect(tab).toHaveFocus();
    await user.keyboard("t");
    pressed("Text");

    // Off the Replay the time slider changes nothing, so it is still and out of the way.
    const slider = scrubber();
    expect(slider).toBeDisabled();
    expect(screen.getByRole("region", { name: "Round player" })).toHaveAttribute("data-idle");

    const round = roundButton();
    round.focus();
    await user.keyboard("p");
    pressed("Pen");
    await user.keyboard("e");
    pressed("Erase");

    round.blur();
    expect(document.body).toHaveFocus();
    await user.keyboard("a");
    pressed("Arrow");
    await user.keyboard(" ]{ArrowRight}");
    expectRound(12);
    expect(slider).toHaveValue("0");
  }

  // The Heatmap's side panel keeps its own keys, as the Stats panel does.
  within(screen.getByRole("complementary", { name: "Heatmap filters" })).getAllByRole("button")[0].focus();
  await user.keyboard("p");
  pressed("Arrow");

  // Keys typed in the evaluation are the page's own.
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  const title = await within(screen.getByRole("region", { name: "Evaluation" })).findByRole("textbox", { name: "Title" });
  title.focus();
  for (const key of ["p", "]", " "]) {
    const typed = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    fireEvent(title, typed);
    expect(typed.defaultPrevented).toBe(false);
  }
  expectRound(12);
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  pressed("Arrow");
});

it("plays from the review after a round pick, and Space on the Replay tab selects the tab", async () => {
  const user = openReview(Response.json(detail));
  await waitFor(() => expectRound(12));
  await waitForTimeline();
  mockFrames();
  await pickRound(user, "Round 13, North");
  const panel = screen.getByRole("tabpanel", { name: "Replay" });
  expect(panel).toHaveFocus();
  await user.keyboard(" ");
  expect(playbackButton("Pause")).toBeVisible();
  await user.keyboard(" ");
  expect(playbackButton("Play")).toBeVisible();
  await user.keyboard("[[");
  expectRound(12);
  expect(panel).toHaveFocus();
  await user.keyboard("]");
  expectRound(13);

  await user.click(screen.getByRole("tab", { name: "Stats" }));
  const replay = screen.getByRole("tab", { name: "Replay" });
  replay.focus();
  await user.keyboard(" ");
  expect(replay).toHaveAttribute("aria-selected", "true");
  expect(playbackButton("Play")).toBeVisible();
  await user.keyboard("[[");
  expectRound(12);
  expect(replay).toHaveFocus();
});

it("leaves typing to the text fields, and the arrow keys to the round buttons and the review tabs", async () => {
  const user = openReview(Response.json(detail));
  const tools = within(await screen.findByRole("toolbar", { name: "Drawing tools" }));
  const marker = tools.getByRole("button", { name: "Marker" });
  await waitFor(() => expect(marker).toBeEnabled());
  await user.click(marker);
  const input = within(screen.getByRole("dialog", { name: "Markers" })).getByRole("textbox", { name: "Marker label" });
  await user.clear(input);
  await user.type(input, "Watch [[here] ");
  expect(input).toHaveValue("Watch [here] ");
  fireEvent.keyDown(input, { key: "ArrowRight", shiftKey: true });
  expect(playbackButton("Play")).toBeVisible();
  expect(scrubber()).toHaveValue("0");

  const rounds = await openRounds(user);
  const first = rounds.getByRole("radio", { name: "Round 12, North" });
  const second = rounds.getByRole("radio", { name: "Round 13, North" });
  first.focus();
  await user.keyboard("{ArrowRight}");
  expect(second).toBeChecked();
  expect(second).toHaveFocus();
  expect(playbackButton("Play")).toBeVisible();
  expect(scrubber()).toHaveValue("0");
  await user.keyboard("{Escape}");

  screen.getByRole("tab", { name: "Replay" }).focus();
  await user.keyboard("{ArrowRight}");
  expect(screen.getByRole("tab", { name: "Utility", selected: true })).toHaveFocus();
  expect(scrubber()).toHaveValue("0");
  expect(playbackButton("Play")).toBeDisabled();
});

it("keeps the clock still on Stats, whose map shows no players, and leaves playback to Replay", async () => {
  const round = { ...detail.rounds[1], ended_at: "2030-01-01T13:00:05.500Z" };
  const rounds = [detail.rounds[0], round, { ...round, number: 14 }];
  const player = {
    player_id: "lark", name: "Lark", agent: "Sage", team_id: "b", position: { x: 100, y: 200 },
    at: round.started_at, previous_event_at: null, alive: true, weapon: null, abilities: [], missing: {},
  };
  const user = openReview(Response.json({ ...detail, rounds }), undefined, number => number === 13
    ? Response.json({
        game_id: inventedGame.id, round_number: number, events: [], missing: {},
        players: [player, { ...player, at: round.ended_at, alive: false }],
        alive: [], star_uses: [],
      } satisfies components["schemas"]["Timeline"])
    : emptyTimeline(number));
  await screen.findByRole("region", { name: "Round player" });
  await pickRound(user, "Round 13, North");
  await user.click(screen.getByRole("tab", { name: "Stats" }));
  const map = within(screen.getByRole("region", { name: "Stats map" }));
  // With no cell of the table pointed at, the map says nothing.
  expect(map.queryByText(/Point at a cell/)).not.toBeInTheDocument();
  expect(map.queryByRole("button", { name: /Lark/ })).not.toBeInTheDocument();
  const slider = scrubber();
  expect(slider).toBeDisabled();
  expect(slider.max).toBe("5.5");

  for (const name of ["Play", "Fast forward"]) {
    expect(screen.getByRole("button", { name })).toBeDisabled();
  }
  slider.focus();
  for (const key of [" ", "[", "]"]) {
    fireEvent.keyDown(slider, { key });
    expect(playbackButton("Play")).toBeDisabled();
    expectRound(13);
    expect(slider).toHaveValue("0");
  }
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  expect(scrubber()).toBeEnabled();
  expect(scrubber()).toHaveValue("0");
});

it("keeps the exact time on the slider of every other tab that has one", async () => {
  const user = openReview(Response.json(detail));
  await waitForTimeline();
  fireEvent.change(scrubber(), { target: { value: "4.2" } });
  for (const name of ["Utility", "Stats", "Heatmap"]) {
    await user.click(screen.getByRole("tab", { name }));
    expect(scrubber()).toHaveValue("4.2");
    expect(scrubber()).toHaveAttribute("step", "any");
    expect(scrubber()).toHaveAttribute("aria-valuetext", "0:04 of 1:30");
    expect(scrubber()).toBeDisabled();
  }
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  scrubber().focus();
  await user.keyboard("{ArrowRight}");
  expect(scrubber()).toHaveValue("5.2");
});

it("pauses on leaving Replay and when the browser tab is hidden, keeping the round, timeline and time", async () => {
  const load = vi.fn(emptyTimeline);
  openReview(Response.json(detail), undefined, load, undefined, true);
  await waitForTimeline();
  fireEvent.keyDown(screen.getByRole("tabpanel", { name: "Replay" }), { key: "]" });
  await waitForTimeline();
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const frame = mockFrames();
  fireEvent.click(playbackButton("Play"));
  await frame();
  await frame(250);
  expect(scrubber()).toHaveValue("0.25");

  fireEvent.click(screen.getByRole("tab", { name: "Stats" }));
  await frame(1000);
  expect(playbackButton("Play")).toBeDisabled();
  fireEvent.keyDown(screen.getByRole("tabpanel", { name: "Stats" }), { key: "[" });
  fireEvent.click(screen.getByRole("tab", { name: "Replay" }));
  expectRound(13);
  expect(scrubber()).toHaveValue("0.25");
  expect(playbackButton("Play")).toBeEnabled();
  expect(load.mock.calls).toEqual([[12], [13]]);

  fireEvent.click(playbackButton("Play"));
  await frame();
  await frame(250);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  await frame(1000);
  expect(scrubber()).toHaveValue("0.5");
  expect(playbackButton("Play")).toBeVisible();
  hidden.mockReturnValue(false);
  fireEvent(document, new Event("visibilitychange"));
  await frame(1000);
  expect(scrubber()).toHaveValue("0.5");
  expect(load.mock.calls).toEqual([[12], [13]]);
});

it("updates the map and roster together while scrubbing and labels the events in team colours", async () => {
  // Invented round with a defuse event and a recorded explosion result.
  const [base] = detail.rounds;
  const round = { ...base, started_at: "2030-01-01T12:00:00.123456+02:00", ended_at: "2030-01-01T10:00:10.123456Z",
    end_reason: "explosion" };
  const at = (second: string) => `2030-01-01T10:00:${second}Z`;
  const abilities: components["schemas"]["Ability"][] = [
    { id: "ability1", charges: 2, missing: {} },
    { id: "ability2", charges: 0, missing: {} },
    { id: "00000000-0000-4000-8000-000000000001", charges: null, missing: { charges: "Charges unavailable." } },
  ];
  const lark = {
    player_id: "lark", name: "Lark", agent: "Sage", team_id: "b", position: { x: 100, y: -2000 },
    at: at("00.123456"), previous_event_at: null, alive: true, weapon: "Sheriff", abilities, missing: {},
  };
  const fern = { ...lark, player_id: "fern", team_id: "a", name: "Fern", agent: "Sova", abilities: null,
    position: { x: 5000, y: -4000 } };
  const load = vi.fn((number: number) => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [],
    players: [lark, fern,
      { ...lark, at: at("03.123456"), position: { x: 1500, y: -2000 }, weapon: "Operator",
        abilities: [{ ...lark.abilities[0], charges: 1 }] },
      { ...fern, at: at("04.123456"), alive: false },
    ],
    events: [
      { kind: "spike", time_recorded: true, at: at("00.123456"), action: "player-completed-pickupBomb", player_id: "lark", site_status: "not_a_plant", missing: {} },
      { kind: "kill", time_recorded: true, at: at("04.123456"), killer_id: "lark", victim_id: "fern" },
      { kind: "spike", time_recorded: true, at: at("05.123456"), action: "Player-completed-PlantBomb", player_id: "lark", site: "A Site", site_status: "named", missing: {} },
      { kind: "kill", time_recorded: true, at: at("06.123455"), killer_id: "fern", victim_id: "absent" },
      { kind: "spike", time_recorded: true, at: at("07.123456"), action: "player-started-defuseBomb", player_id: "fern", site_status: "not_a_plant", missing: {} },
      { kind: "spike", time_recorded: true, at: at("08.123456"), action: "player-completed-defuseBomb", player_id: "fern", site_status: "not_a_plant", missing: {} },
    ],
  } satisfies components["schemas"]["Timeline"]));
  openReview(Response.json({ ...detail, rounds: [round] }), Response.json({ team_id: "b" }), load);
  const map = within(await screen.findByRole("region", { name: "Replay map" }));
  const marker = await map.findByRole("button", { name: /^Lark/ });
  const roster = within(screen.getByRole("complementary", { name: "Round details" }));
  expect(scrubber()).toHaveAttribute("aria-valuetext", "0:00 of 0:10");
  const south = roster.getByRole("heading", { name: "South Defense" });
  const north = roster.getByRole("heading", { name: "North Attack" });
  expect(within(south).getByText("South")).toHaveAttribute("data-team", "coach");
  expect(within(north).getByText("North")).toHaveAttribute("data-team", "opponent");
  expect(south.compareDocumentPosition(north) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  const larkRow = within(roster.getByRole("list", { name: "South players" }));
  expect(larkRow.getByText("Sage")).toBeVisible();
  expect(larkRow.getByText("Alive")).toBeVisible();
  // The roster row names the agent only, as on the prototype; the map marker still names the weapon.
  expect(larkRow.queryByText("Sheriff")).not.toBeInTheDocument();
  expect(marker).toHaveAccessibleName("Lark, Sage, Sheriff, Health not recorded, Carrying the spike");
  expect(larkRow.getByRole("img", { name: "Has the spike" })).toBeVisible();
  expect(larkRow.getByText("Slow Orb, 2 left")).toBeVisible();
  expect(larkRow.getByText("Healing Orb, used or not bought")).toBeVisible();
  // One recorded under a name the catalog doesn't have, and one that isn't recorded at all.
  expect(larkRow.getAllByText("Unknown ability, not recorded")).toHaveLength(2);
  expect(larkRow.queryByText(lark.abilities[2].id, { exact: false })).not.toBeInTheDocument();

  const slider = scrubber();
  fireEvent.pointerDown(slider, { button: 0, pointerId: 1 });
  fireEvent.change(slider, { target: { value: 1.5 } });
  const point = mapProjection(getMapByName("Ascent")!, "attacker").project({ x: 800, y: -2000 });
  const coordinates = marker.closest("g")!.getAttribute("transform")!.slice(10, -1).split(" ").map(Number);
  expect(coordinates[0]).toBeCloseTo(point.x);
  expect(coordinates[1]).toBeCloseTo(point.y);
  expect(larkRow.getByText("Slow Orb, 2 left")).toBeVisible();
  fireEvent.change(slider, { target: { value: 5 } });
  fireEvent.pointerUp(window, { pointerId: 1 });
  expect(slider).toHaveAttribute("aria-valuetext", "0:05 of 0:10");
  expect(roster.getByText("Spike planted on A Site")).toBeVisible();
  expect(larkRow.queryByRole("img", { name: "Has the spike" })).not.toBeInTheDocument();
  expect(larkRow.getByText("Slow Orb, 1 left")).toBeVisible();
  expect(larkRow.queryByText("Operator")).not.toBeInTheDocument();
  expect(map.getByRole("button", { name: "Lark, Sage, Operator, Health not recorded" })).toBeVisible();
  expect(map.getByRole("button", { name: /^Fern/ })).toHaveAttribute("data-dead", "true");
  expect(roster.getByText("Dead").closest("li")).toHaveAttribute("data-dead", "true");

  expect(screen.getByRole("button", { name: "Lark killed Fern, 0:04" })).toHaveAttribute("data-team", "coach");
  expect(screen.getByRole("button", { name: "Fern killed Unknown player, 0:05" })).toHaveAttribute("data-team", "opponent");
  expect(screen.getByRole("button", { name: "Lark planted the spike on A Site, 0:05" })).toHaveAttribute("data-kind", "plant");
  expect(screen.getByRole("button", { name: "Spike defused, 0:08" })).toHaveAttribute("data-kind", "defused");
  // Each mark is a button a screen reader reads, in time order. How the round ended is in the round's details.
  expect(within(screen.getByRole("group", { name: "What happened" })).getAllByRole("button")
    .map(button => button.getAttribute("aria-label"))).toEqual(["Lark killed Fern, 0:04",
    "Lark planted the spike on A Site, 0:05", "Fern killed Unknown player, 0:05", "Spike defused, 0:08"]);
  expect(roundLine()).toHaveTextContent("won, spike exploded");

  const key = openMapKey();
  fireEvent.change(slider, { target: { value: 9 } });
  expect(key.getByText("Spike defused")).toBeVisible();
  fireEvent.change(slider, { target: { value: 10 } });
  expect(key.queryByText("Spike defused")).not.toBeInTheDocument();
  expect(key.getByText("Spike exploded")).toBeVisible();
  expect(load.mock.calls).toEqual([[round.number]]);
});

it("draws a kill over the area names and under the players, and says in the Map key whose colour is whose", async () => {
  // Invented: Lark kills Fern at 0:04. The match data has no name for Lark's team.
  const at = (second: number) => `2030-01-01T12:00:0${second}Z`;
  const [north, south] = detail.game.teams;
  const lark = {
    player_id: "lark", name: "Lark", agent: "Sage", team_id: "b", position: { x: 100, y: -2000 },
    at: at(0), previous_event_at: null, alive: true, weapon: null, abilities: null, missing: {},
  };
  const fern = { ...lark, player_id: "fern", name: "Fern", team_id: "a", position: { x: 5000, y: -4000 } };
  const user = openReview(Response.json({
    ...detail, game: { ...detail.game, teams: [north, { ...south, name: null, missing: { name: "No name recorded." } }] },
  }), Response.json({ team_id: "b" }), number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: [lark, fern, { ...fern, at: at(4), alive: false }],
    events: [{ kind: "kill", time_recorded: true, at: at(4), killer_id: "lark", victim_id: "fern" }],
  } satisfies components["schemas"]["Timeline"]));
  const map = await screen.findByRole("region", { name: "Replay map" });
  const player = await within(map).findByRole("button", { name: /^Lark/ });
  // Nothing is written above the map but art that is not installed: the key is in the Appearance menu, one line per
  // fact.
  const above = [...map.querySelector(".map-notices")!.children].map(note => note.textContent);
  expect(above.filter(note => !["Map picture missing", "Agent pictures missing"].includes(note ?? ""))).toEqual([]);
  const key = openMapKey();
  expect(key.getAllByRole("listitem").map(item => item.textContent)).toEqual([
    "Team unknown", "North", "Death", "Health left", "Estimated movement", "Spike carrier unknown",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(within(map).queryByRole("img")).not.toBeInTheDocument();
  fireEvent.change(scrubber(), { target: { value: 4 } });
  const line = within(map).getByRole("img", { name: "Lark killed Fern" });
  expect(line).toHaveAttribute("data-team", "coach");
  // Its head ends just before Fern's icon, which is 48 map units wide.
  expect(line.querySelector(".review-kill-head")).toHaveAttribute("transform", expect.stringMatching(/^translate\(-25\D/));
  expect(map.querySelector(".map-areas")!.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(line.compareDocumentPosition(player) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  // The Stats map does not reuse the Replay's players or its key.
  await user.click(screen.getByRole("tab", { name: "Stats" }));
  const statsMap = within(screen.getByRole("region", { name: "Stats map" }));
  expect(statsMap.queryByRole("img", { name: "Lark killed Fern" })).not.toBeInTheDocument();
  expect(statsMap.queryByText(/^Teal: /)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(screen.queryByRole("region", { name: "Map key" })).not.toBeInTheDocument();
});

it("omits Death when only the killer has a recorded position", async () => {
  const at = "2030-01-01T12:00:04Z";
  const killer = {
    player_id: "lark", name: "Lark", agent: "Sage", team_id: "b", position: { x: 100, y: -2000 },
    at, previous_event_at: null, alive: true, weapon: null, abilities: null, missing: {},
  };
  const victim = { ...killer, player_id: "fern", name: "Fern", team_id: "a", position: null, alive: false };
  openReview(Response.json(detail), Response.json({ team_id: "b" }), number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: [killer, victim],
    events: [{ kind: "kill", time_recorded: true, at, killer_id: "lark", victim_id: "fern" }],
  } satisfies components["schemas"]["Timeline"]));
  const map = await screen.findByRole("region", { name: "Replay map" });
  fireEvent.change(scrubber(), { target: { value: 4 } });
  await within(map).findByRole("button", { name: /^Lark/ });
  expect(map.querySelector(".map-death")).toBeNull();
  expect(within(map).queryByRole("img", { name: "Lark killed Fern" })).toBeNull();
  expect(openMapKey().queryByText("Death")).not.toBeInTheDocument();
});

it.each([
  ["Cypher", "trapwire"], ["Astra", "stars"],
])("lists only the dashed cast tag for %s placing %s", async (agent, ability_id) => {
  const at = detail.rounds[0].started_at;
  const position = { x: 100, y: -2000 };
  openReview(Response.json(detail), Response.json({ team_id: "b" }), number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [],
    players: [{ player_id: "lark", name: "Lark", agent, team_id: "b", position,
      at, previous_event_at: null, alive: true, weapon: null, abilities: null, missing: {} }],
    events: [{ kind: "cast", time_recorded: true, at, player_id: "lark", ability_id, charges_left: 0,
      cast_position: position, position_source: "feed", screen_deploy: false, missing: {} }],
  } satisfies components["schemas"]["Timeline"]));
  const map = await screen.findByRole("region", { name: "Replay map" });
  await within(map).findByRole("button", { name: /^Lark/ });
  expect(map.querySelector(".cast-pin[data-afar]")).toBeInTheDocument();
  const key = openMapKey();
  expect(key.getByText("Placed from afar, spot unknown")).toBeInTheDocument();
  expect(key.queryByText("Cast from here, not landing")).not.toBeInTheDocument();
});

it("keeps the Map key to a drawn mark and a few words each, and only for the marks this round shows", async () => {
  // Invented: Lark casts a Toxic Screen aimed forward and a Trapwire, with no kill in the round.
  const at = (second: number) => `2030-01-01T12:00:0${second}Z`;
  const lark = {
    player_id: "lark", name: "Lark", agent: "Viper", team_id: "b", position: { x: 100, y: -2000 },
    at: at(0), previous_event_at: null, alive: true, weapon: null, abilities: null, missing: {},
  };
  const castOf = (ability_id: string, second: number) => ({
    kind: "cast" as const, time_recorded: true, at: at(second), player_id: "lark", ability_id, charges_left: 0,
    screen_deploy: ability_id === "toxic-screen",
    cast_position: { x: 100, y: -2000 }, cast_direction: { x: 0, y: 1 }, position_source: "feed" as const, missing: {},
  });
  openReview(Response.json(detail), Response.json({ team_id: "b" }), number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: [lark],
    events: [castOf("toxic-screen", 1), castOf("trapwire", 2)],
  } satisfies components["schemas"]["Timeline"]));
  await within(await screen.findByRole("region", { name: "Replay map" })).findByRole("button", { name: /^Lark/ });
  const key = openMapKey();
  const items = key.getAllByRole("listitem");
  expect(items.map(item => item.textContent)).toEqual([
    "South", "North", "Cast from here, not landing", "Placed from afar, spot unknown", "Toxic Screen sent from here",
    "Screen 60 m max, endpoint unknown", "Health left", "Estimated movement", "Spike carrier unknown",
  ]);
  // No death in this round, so no entry for one; each mark is drawn, and the longer fact is on hover.
  expect(key.queryByText("Death")).not.toBeInTheDocument();
  for (const item of items.slice(0, -1)) expect(item.querySelector("svg.map-key-sample")).toBeInTheDocument();
  expect(key.getByText("Cast from here, not landing").closest("li")).toHaveAttribute("title",
    "A tag marks where the player cast the ability, not where it landed.");
  expect(key.getByText("Placed from afar, spot unknown").closest("li")!.getAttribute("title"))
    .toMatch(/Where it was placed is not in the data\.$/);
  // A phone has no hover. Both qualifications must be visible without the title.
  expect(key.getByText("Screen 60 m max, endpoint unknown")).toBeVisible();
  // Nothing in the key is a sentence.
  for (const item of items) expect(item.textContent!.split(/\s+/).length).toBeLessThanOrEqual(6);
});

it.each([
  ["defuse", "Spike defused", true],
  ["explosion", "Spike exploded", true],
  ["defuse", "Spike defused", false],
  ["explosion", "Spike exploded", false],
])("shows the recorded %s (%s) at round end with plant event: %s", async (end_reason, label, hasPlant) => {
  // Invented round with no spike event for the recorded ending.
  const round = { ...detail.rounds[0], end_reason };
  openReview(Response.json({ ...detail, rounds: [round] }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [],
    players: [{
      player_id: "lark", name: "Lark", agent: "Sage", team_id: "b", position: { x: 100, y: 200 },
      at: round.started_at, previous_event_at: null, alive: true, weapon: null, abilities: [], missing: {},
    }],
    events: hasPlant ? [{
      kind: "spike", time_recorded: true, at: "2030-01-01T12:00:05Z", action: "player-completed-plantBomb", player_id: "lark", site: null, site_status: "no_position", missing: { site: "The planter's position was not recorded." },
    }] : [],
  } satisfies components["schemas"]["Timeline"]));
  await screen.findByRole("button", { name: /^Lark, Sage/ });
  const roster = within(screen.getByRole("complementary", { name: "Round details" }));
  const map = openMapKey();
  const slider = scrubber();

  fireEvent.change(slider, { target: { value: 89 } });
  if (hasPlant) {
    const heading = roster.getByText("Spike planted, site unknown");
    expect(heading).toBeVisible();
    expect(heading).toHaveAttribute("title", "The planter's position was not recorded.");
  }
  expect(map.getByText(hasPlant ? "Spike planted - spot unknown" : "Spike carrier unknown")).toBeVisible();
  fireEvent.change(slider, { target: { value: 90 } });
  expect(roster.queryByText("Spike planted, site unknown")).not.toBeInTheDocument();
  expect(map.queryByText(label)).toBeInTheDocument();
});

it.each([
  ["gRe-NaDe", "C ability, 2 left"],
  ["ABILITY_1", "Q ability, 2 left"],
  ["Ability-2", "E ability, 2 left"],
  ["ULTI_MATE", "Ultimate, 2 left"],
  ["bright_flash", "Unknown ability, 2 left"],
])("labels the ability %s when the catalog has no name", async (id, label) => {
  openReview(Response.json(detail), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, events: [], missing: {},
    players: [{
      player_id: "lark", name: "Lark", agent: null, team_id: "b", position: null,
      at: detail.rounds[0].started_at, previous_event_at: null, alive: true, weapon: null, abilities: [{ id, charges: 2, missing: {} }],
      missing: { agent: "No agent recorded.", position: "No position recorded." },
    }],
    alive: [], star_uses: [],
  } satisfies components["schemas"]["Timeline"]));
  const roster = within(await screen.findByRole("complementary", { name: "Round details" }));
  expect(await roster.findByText(label)).toBeVisible();
});

it("explains missing kills and spike events beside the slider only when events are null", async () => {
  const reason = "No events could be read for this round.";
  const user = openReview(Response.json(detail), undefined, number => number === 12 ? Response.json({
    game_id: inventedGame.id, round_number: number, players: [], events: null, missing: { events: reason },
    alive: [], star_uses: [],
  } satisfies components["schemas"]["Timeline"]) : emptyTimeline(number));
  const notice = await screen.findByText("Kills and spike missing");
  expect(notice).toBeVisible();
  expect(notice).toHaveAttribute("title", reason);
  expect(scrubber()).toHaveAccessibleDescription("Kills and spike missing");
  expect(within(screen.getByRole("region", { name: "Round player" })).queryByRole("group", { name: "What happened" }))
    .not.toBeInTheDocument();

  await pickRound(user, "Round 13, North");
  await waitForTimeline();
  expect(notice).not.toBeInTheDocument();
  expect(scrubber()).not.toHaveAccessibleDescription();
});

it.each(["Replay", "Utility", "Stats", "Heatmap"])("reports a failed round load in %s", async name => {
  const reason = "The match data can't be read right now.";
  let finishRequest!: (response: Response) => void;
  const pending = new Promise<Response>(resolve => { finishRequest = resolve; });
  const user = openReview(Response.json(detail), undefined, number => number === 12 ? pending : emptyTimeline(number));
  await user.click(await screen.findByRole("tab", { name }));
  expect(screen.queryByText("Kills and spike missing")).not.toBeInTheDocument();

  finishRequest(Response.json({ detail: reason }, { status: 503 }));
  const area = name === "Replay" ? screen.getByRole("complementary", { name: "Round details" })
    : screen.getByRole("region", { name: "Round player" });
  const notice = await within(area).findByText("Round 12 didn't load.");
  expect(notice).toHaveClass("form-error");
  expect(screen.queryByText("Kills and spike missing")).not.toBeInTheDocument();
  expect(scrubber()).not.toHaveAccessibleDescription();

  await pickRound(user, "Round 13, North");
  await waitFor(() => expect(notice).not.toBeInTheDocument());
  expect(scrubber()).not.toHaveAccessibleDescription();
});

it("names each side in the roster in a coach's words, and a side code it doesn't know as unknown", async () => {
  const rounds = detail.rounds.map(round => ({
    ...round, teams: round.teams.map(team => ({ ...team, side: team.team_id === "a" ? "SIDE_UNSPECIFIED" : "defender" })),
  }));
  openReview(Response.json({ ...detail, rounds }));
  const roster = within(await screen.findByRole("complementary", { name: "Round details" }));
  expect(await roster.findByRole("heading", { name: "North Side unknown" })).toBeInTheDocument();
  expect(roster.getByRole("heading", { name: "South Defense" })).toBeInTheDocument();
  expect(screen.queryByText(/SIDE_/)).not.toBeInTheDocument();
});

it.each([
  ["SIDE_ATTACK_UNKNOWN", "post-defense", "Side unknown", "Side unknown"],
  [" ATTACKER ", " Defence ", "Attack", "Defense"],
  ["attack", "DEFENDER", "Attack", "Defense"],
  ["at-tack", "SIDE_DEFENDER", "Side unknown", "Side unknown"],
  ["constructor", "__proto__", "Side unknown", "Side unknown"],
  ["attack!", "defense", "Side unknown", "Defense"],
])("reads roster side codes as the round halves do (%s and %s)", async (north, south, northLabel, southLabel) => {
  const rounds = detail.rounds.map(round => ({
    ...round, teams: round.teams.map(team => ({ ...team, side: team.team_id === "a" ? north : south })),
  }));
  openReview(Response.json({ ...detail, rounds }));
  const roster = within(await screen.findByRole("complementary", { name: "Round details" }));
  const [northHeading, southHeading] = roster.getAllByRole("heading", { level: 3 });
  expect(northHeading).toHaveAccessibleName(`North ${northLabel}`);
  expect(southHeading).toHaveAccessibleName(`South ${southLabel}`);
});

it("says a recorded defuse in the round's details on Replay, and nothing of how the round ended on Economy", async () => {
  // Invented round with a recorded defuse and an empty event list.
  const round = { ...detail.rounds[0], end_reason: "defuse" };
  const user = openReview(Response.json({ ...detail, rounds: [round] }));
  await waitForTimeline();
  expect(roundLine()).toHaveTextContent("North won, spike defused");

  await user.click(screen.getByRole("tab", { name: "Stats" }));
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  expect(document.body).not.toHaveTextContent(/defused/i);
});

it("leaves the timeline out of a round without a recorded end, as nothing on it could be placed", async () => {
  const round = { ...detail.rounds[0], ended_at: null, clock: {
    round_seconds: 100, spike_seconds: 45, barriers_drop: 30,
    stretches: [{ shows: "buy_phase", starts: 0, zero_at: 30, unknown: null },
      { shows: "round", starts: 30, zero_at: 130, unknown: null }],
  } };
  openReview(Response.json({ ...detail, rounds: [round] }));
  // The recorded barrier drop is said in words instead.
  expect(await screen.findByText("Round time missing")).toHaveAttribute("title", expect.stringContaining("Barriers dropped at 0:30"));
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Barriers drop/ })).not.toBeInTheDocument();
});

it("seeks forward and back across a health report without anticipating it", async () => {
  const player = {
    player_id: "lark", name: "Lark", team_id: "b", agent: "Sage", at: detail.rounds[0].started_at,
    previous_event_at: null, alive: true, position: { x: 10, y: 15 }, weapon: null, abilities: [], missing: {}, health: 100,
  };
  openReview(Response.json(detail), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, events: [], missing: {}, alive: [], star_uses: [],
    players: [player, { ...player, at: "2030-01-01T12:00:05Z", previous_event_at: player.at, health: 72 }],
  } satisfies components["schemas"]["Timeline"]));
  const health = () => screen.getByRole("list", { name: "South players" }).querySelector(".review-roster-health");
  await waitFor(() => expect(health()).toHaveTextContent("100 HP"));
  fireEvent.change(scrubber(), { target: { value: 5 } });
  expect(health()).toHaveTextContent("72 HP");
  fireEvent.change(scrubber(), { target: { value: 4.9 } });
  expect(health()).toHaveTextContent("100 HP");
});

// An invented round's clock: the barriers drop 30 seconds in, or the drop wasn't recorded.
it.each([
  [30, "Barriers drop, 0:30"],
  [null, undefined],
])("names the barrier drop at %s seconds on the bar, and has no mark when it wasn't recorded", async (drop, label) => {
  const unknown = drop === null ? "The barrier drop was not recorded for this round, so the time left can't be told." : null;
  const round = { ...detail.rounds[0], clock: { round_seconds: 100, spike_seconds: 45, barriers_drop: drop, stretches: drop === null
    ? [{ shows: "round" as const, starts: 0, zero_at: null, unknown }]
    : [{ shows: "buy_phase" as const, starts: 0, zero_at: drop, unknown: null },
      { shows: "round" as const, starts: drop, zero_at: drop + 100, unknown: null }] } };
  openReview(Response.json({ ...detail, rounds: [round] }));
  await waitForTimeline();
  if (label === undefined) {
    expect(screen.queryByRole("button", { name: /^Barriers drop/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Barriers drop")).not.toBeInTheDocument();
    return;
  }
  const mark = screen.getByRole("button", { name: label });
  expect(mark).toHaveAttribute("data-kind", "barriers");
  // Its name is written under the bar too, where it happened.
  expect(screen.getByText("Barriers drop", { selector: ".round-player-word" })).toBeInTheDocument();
});

it("hides a defuse from the event list in Economy and keeps the plant", async () => {
  // Invented round with a defuse at its end.
  const round = { ...detail.rounds[0], end_reason: "defuse" };
  const spike = (at: string, action: string) => (
    { kind: "spike" as const, time_recorded: true, at, action, player_id: "fern",
      site_status: action === "player-completed-plantBomb" ? "no_position" as const : "not_a_plant" as const,
      missing: {} });
  const user = openReview(Response.json({ ...detail, rounds: [round] }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: [],
    events: [spike("2030-01-01T12:00:30Z", "player-completed-plantBomb"), spike(round.ended_at, "player-completed-defuseBomb")],
  } satisfies components["schemas"]["Timeline"]));
  expect(await screen.findByRole("button", { name: "Spike defused, 1:30" })).toHaveAttribute("data-kind", "defused");

  await user.click(screen.getByRole("tab", { name: "Stats" }));
  expect(screen.getByRole("button", { name: "Spike defused, 1:30" })).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  expect(screen.queryByRole("button", { name: "Spike defused, 1:30" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Spike planted, 0:30" })).toBeInTheDocument();
});

it("marks a kill at the round's very end in its team's colour", async () => {
  const [round] = detail.rounds;
  openReview(Response.json({ ...detail, rounds: [round] }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [],
    players: [{ player_id: "lark", team_id: "a", name: "Lark", agent: "Sage", alive: true,
      at: round.started_at, previous_event_at: null, position: null, weapon: null, abilities: [], missing: {} }],
    events: [{ kind: "kill", time_recorded: true, at: round.ended_at, killer_id: "lark", victim_id: "wren" }],
  } satisfies components["schemas"]["Timeline"]));
  const kill = await screen.findByRole("button", { name: "Lark killed Unknown player, 1:30" });
  expect(kill).toHaveAttribute("data-team", "coach");
  expect(kill).toHaveAttribute("data-kind", "kill");
});

it("shows the two kill-only players in the roster from the kill on without drawing either on the map", async () => {
  // Invented: the service gives the victim a sample at the kill. The killer is known only from the kill itself.
  openReview(Response.json(detail), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [],
    players: [{ player_id: "kite", team_id: "a", name: null, agent: null, alive: false, at: "2030-01-01T12:00:20Z",
      previous_event_at: null, position: null, weapon: null, abilities: null, missing: {} }],
    roster: [{ player_id: "fern", team_id: "b", name: "Fern", missing: {} },
      { player_id: "kite", team_id: "a", name: "Kite", missing: {} }],
    events: [{ kind: "kill", time_recorded: true, at: "2030-01-01T12:00:20Z", killer_id: "fern", victim_id: "kite" }],
  } satisfies components["schemas"]["Timeline"]));
  await screen.findByRole("button", { name: "Fern killed Kite, 0:20" });
  const map = within(screen.getByRole("region", { name: "Replay map" }));
  const roster = within(screen.getByRole("complementary", { name: "Round details" }));
  const seek = (value: number) => fireEvent.change(scrubber(), { target: { value } });
  seek(19);
  expect(roster.queryAllByRole("listitem")).toHaveLength(0);
  seek(20);
  const opponent = within(roster.getByRole("list", { name: "South players" }));
  const coach = within(roster.getByRole("list", { name: "North players" }));
  expect(opponent.getByText("Fern")).toBeVisible();
  expect(opponent.getByText("status unknown")).toBeVisible();
  expect(coach.getByText("Kite")).toBeVisible();
  expect(coach.getByText("Dead")).toBeVisible();
  // The roster row names the agent only, so there is no weapon to mark as unavailable.
  for (const label of ["Unknown agent", "Abilities unavailable"]) {
    expect(coach.getByText(label)).toBeVisible();
    expect(opponent.getByText(label)).toHaveAttribute("title", "No record of this player in this round.");
  }
  expect(map.queryByRole("button", { name: /Fern|Kite/ })).not.toBeInTheDocument();
  seek(19);
  expect(roster.queryAllByRole("listitem")).toHaveLength(0);
});

it("labels and colours a kill from the game roster when the killer has no round sample", async () => {
  const [round] = detail.rounds;
  openReview(Response.json(detail), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [],
    roster: [{ player_id: "fern", team_id: "b", name: "Fern", missing: {} },
      { player_id: "kite", team_id: "a", name: "Kite", missing: {} }],
    players: [{ player_id: "kite", team_id: "a", name: null, agent: null, alive: true, at: round.started_at,
      previous_event_at: null, position: null, weapon: null, abilities: [], missing: {} }],
    events: [{ kind: "kill", time_recorded: true, at: round.ended_at, killer_id: "fern", victim_id: "kite" }],
  } satisfies components["schemas"]["Timeline"]));
  expect(await screen.findByRole("button", { name: "Fern killed Kite, 1:30" })).toHaveAttribute("data-team", "opponent");
  // The roster names Kite as the mark does, although Kite's own record has no name.
  expect(within(screen.getByRole("list", { name: "North players" })).getByText("Kite")).toBeVisible();
});

it("names a kill's players as the list beside the map does at that moment", async () => {
  // Invented: both names are corrected at 0:10, between the two kills.
  const at = (second: number) => `2030-01-01T12:00:${String(second).padStart(2, "0")}Z`;
  const sample = (second: number, player_id: string, team_id: string, name: string) => ({ player_id, team_id, name,
    at: at(second), previous_event_at: null, agent: null, alive: true, position: null, weapon: null, abilities: [], missing: {} });
  const kill = (second: number) => ({ kind: "kill" as const, time_recorded: true, at: at(second), killer_id: "fern",
    victim_id: "kite" });
  openReview(Response.json(detail), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [],
    roster: [{ player_id: "fern", team_id: "b", name: "Fern", missing: {} },
      { player_id: "kite", team_id: "a", name: "Kite", missing: {} }],
    players: [sample(0, "fern", "b", "Fren"), sample(0, "kite", "a", "Kiet"), sample(10, "fern", "b", "Fern"),
      sample(10, "kite", "a", "Kite")],
    events: [kill(5), kill(20)],
  } satisfies components["schemas"]["Timeline"]));
  for (const [second, killer, victim] of [["05", "Fren", "Kiet"], ["20", "Fern", "Kite"]]) {
    expect(await screen.findByRole("button", { name: `${killer} killed ${victim}, 0:${second}` })).toHaveAttribute("data-team", "opponent");
    fireEvent.change(scrubber(), { target: { value: second } });
    expect(within(screen.getByRole("list", { name: "South players" })).getByText(killer)).toBeVisible();
    expect(within(screen.getByRole("list", { name: "North players" })).getByText(victim)).toBeVisible();
  }
});

it("names a player whose team isn't known on a kill mark without a team colour", async () => {
  openReview(Response.json(detail), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: null,
    roster: [{ player_id: "fern", team_id: null, name: "Fern", missing: { team_id: "No team recorded." } },
      { player_id: "kite", team_id: "a", name: "Kite", missing: {} }],
    events: [{ kind: "kill", time_recorded: true, at: "2030-01-01T12:00:20Z", killer_id: "fern", victim_id: "kite" }],
  } satisfies components["schemas"]["Timeline"]));
  expect(await screen.findByRole("button", { name: "Fern killed Kite, 0:20" })).not.toHaveAttribute("data-team");
});

it("keeps each face on its player's place, close to another or not, whatever time the coach goes to while playing", async () => {
  // Invented: Moth stands right next to Wren, closer than a face is wide, and steps closer by 0:02.
  const view = mapProjection(getMapByName("Ascent")!, "attacker");
  const sample = (name: string, second: number, x: number) => ({
    player_id: name.toLowerCase(), name, agent: "Sage", team_id: "a", alive: true, weapon: null, abilities: [], missing: {},
    at: `2030-01-01T12:00:0${second}Z`, previous_event_at: `2030-01-01T12:00:0${second}Z`,
    position: view.unproject({ x, y: 400 }),
  });
  openReview(Response.json({ ...detail, rounds: [detail.rounds[0]] }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, events: [], missing: {},
    players: [sample("Wren", 0, 300), sample("Moth", 0, 320), sample("Moth", 2, 310)],
    alive: [], star_uses: [],
  } satisfies components["schemas"]["Timeline"]));
  await screen.findByRole("button", { name: /^Wren/ });
  const placeOf = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) }).closest("g")!
    .getAttribute("transform")!.slice(10, -1).split(" ").map(Number);
  const onPlaces = (mothX: number) => {
    expect(placeOf("Wren")).toEqual([expect.closeTo(300, 6), expect.closeTo(400, 6)]);
    expect(placeOf("Moth")).toEqual([expect.closeTo(mothX, 6), expect.closeTo(400, 6)]);
  };
  const frame = mockFrames();
  onPlaces(320);
  fireEvent.click(playbackButton("Play"));
  await frame();
  await frame(50);
  for (let step = 0; step < 2; step++) fireEvent.keyDown(document.body, { key: "ArrowRight" });
  expect(scrubber()).toHaveValue("2.05");
  onPlaces(310);
  fireEvent.click(screen.getByRole("button", { name: /pick a round$/ }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Rounds" })).getByRole("radio", { name: "Round 12, North" }));
  expect(scrubber()).toHaveValue("0");
  onPlaces(320);
});

it("places marks with unrecorded times at their feed position and labels the missing time", async () => {
  const at = "2030-01-01T12:00:45Z";
  openReview(Response.json(detail), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: [],
    events: [
      { kind: "kill", time_recorded: false, at, killer_id: "lark", victim_id: "wren" },
      { kind: "spike", time_recorded: false, at, action: "player-completed-plantBomb", player_id: "lark", site_status: "no_position", missing: { site: "The planter's position was not recorded." } },
      { kind: "spike", time_recorded: false, at, action: "player-completed-defuseBomb", player_id: "fern", site_status: "not_a_plant", missing: {} },
    ],
  } satisfies components["schemas"]["Timeline"]));
  for (const label of ["Unknown player killed Unknown player", "Spike planted", "Spike defused"]) {
    expect(await screen.findByRole("button", { name: `${label}, time not recorded` })).toBeInTheDocument();
  }
});

it("marks a kill at the end of a defused round without a defuse it has no record of", async () => {
  const round = { ...detail.rounds[0], end_reason: "defuse" };
  openReview(Response.json({ ...detail, rounds: [round] }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: [],
    events: [{ kind: "kill", time_recorded: true, at: round.ended_at, killer_id: "lark", victim_id: "wren" }],
  } satisfies components["schemas"]["Timeline"]));
  expect(await screen.findByRole("button", { name: "Unknown player killed Unknown player, 1:30" })).toBeInTheDocument();
  // The record says how the round ended, but has no defuse event: the timeline puts nothing it can't place.
  expect(screen.queryByRole("button", { name: /^Spike defused/ })).not.toBeInTheDocument();
  expect(roundLine()).toHaveTextContent("North won, spike defused");
});

it("rewinds the chosen round when it is picked again, and plays it from where it is with Space", async () => {
  const user = openReview(Response.json(detail));
  await waitFor(() => expectRound(12));
  const slider = scrubber();
  fireEvent.change(slider, { target: { value: 15 } });
  await pickRound(user, "Round 12, North");
  expect(slider).toHaveValue("0");
  expect(playbackButton("Play")).toBeVisible();

  // A round picked with the pointer gives the focus back to the review, where Space plays.
  fireEvent.change(slider, { target: { value: 15 } });
  expect(screen.getByRole("tabpanel", { name: "Replay" })).toHaveFocus();
  mockFrames();
  await user.keyboard(" ");
  expect(slider).toHaveValue("15");
  expectRound(12);
  expect(playbackButton("Pause")).toBeVisible();
});

it("says what a mark is on hover and focus, and goes to two seconds before it on a click", async () => {
  const [round] = detail.rounds;
  const user = openReview(Response.json({ ...detail, rounds: [round] }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: [],
    events: [
      { kind: "kill", time_recorded: true, at: "2030-01-01T12:00:20Z", killer_id: "lark", victim_id: "wren" },
      { kind: "spike", time_recorded: true, at: round.ended_at, action: "player-completed-defuseBomb", player_id: "fern", site_status: "not_a_plant", missing: {} },
    ],
  } satisfies components["schemas"]["Timeline"]));
  const kill = await screen.findByRole("button", { name: "Unknown player killed Unknown player, 0:20" });
  const tip = () => document.querySelector(".round-player-tip")?.textContent;
  await user.hover(kill);
  expect(tip()).toBe("Unknown player killed Unknown player0:20");
  await user.unhover(kill);
  expect(tip()).toBeUndefined();
  await user.click(kill);
  expect(scrubber()).toHaveValue("18");

  // The marks are one stop for Tab; the arrow keys go along them.
  const defuse = screen.getByRole("button", { name: "Spike defused, 1:30" });
  expect(defuse).toHaveAttribute("tabindex", "-1");
  kill.focus();
  await user.keyboard("{ArrowRight}");
  expect(defuse).toHaveFocus();
  expect(tip()).toBe("Spike defused1:30");
});

it("labels the marks on every tab, without the defuse on Stats Economy", async () => {
  const [round] = detail.rounds;
  const user = openReview(Response.json({ ...detail, rounds: [round] }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: [],
    events: [
      { kind: "kill", time_recorded: true, at: "2030-01-01T12:00:20Z", killer_id: "lark", victim_id: "wren" },
      { kind: "spike", time_recorded: true, at: round.ended_at, action: "player-completed-defuseBomb", player_id: "fern", site_status: "not_a_plant", missing: {} },
    ],
  } satisfies components["schemas"]["Timeline"]));
  const marks = async () => within(await screen.findByRole("group", { name: "What happened" })).getAllByRole("button")
    .map(button => button.getAttribute("aria-label"));
  expect(await marks()).toEqual(["Unknown player killed Unknown player, 0:20", "Spike defused, 1:30"]);

  for (const name of ["Utility", "Heatmap", "Stats"]) {
    await user.click(screen.getByRole("tab", { name }));
    expect(await marks()).toEqual(["Unknown player killed Unknown player, 0:20", "Spike defused, 1:30"]);
    // Off the Replay the marks are still, like the slider.
    for (const button of screen.getAllByRole("button", { name: /, \d:\d\d$/ })) expect(button).toBeDisabled();
  }
  await user.click(screen.getByRole("tab", { name: "Economy" }));
  expect(await marks()).toEqual(["Unknown player killed Unknown player, 0:20"]);
});

it.each([
  ["elimination", "a", "North won, all of South killed", "all of South killed"],
  ["explosion", "b", "South won, spike exploded", "spike exploded"],
  ["roundVoided", "a", "North won, how it ended unavailable", "how it ended unavailable"],
  [null, null, "Winner unknown, how it ended unavailable", "how it ended unavailable"],
] as const)("uses the same round-end wording for %s in the round's details and the round picker", async (reason, winner, label, how) => {
  const unavailable = "No round-end reason was recorded.";
  const round = { ...detail.rounds[0], winner_team_id: winner, end_reason: reason,
    missing: reason === null ? { end_reason: unavailable } : {} };
  const user = openReview(Response.json({ ...detail, rounds: [round] }));
  await waitForTimeline();
  // Two words on screen, how it ended on hover and for a screen reader.
  expect(roundLine()).toHaveTextContent(new RegExp(`^${label}$`));
  const result = roundLine()!;
  if (reason === null) expect(result).toHaveAttribute("title", expect.stringContaining(unavailable));
  if (reason === "roundVoided") {
    expect(result).toHaveAttribute("title", expect.stringContaining("The record's wording for how the round ended wasn't recognised."));
  }
  // The round chip says the same to a screen reader. Its hover card shows the buys and never the result (D-057).
  const chip = (await openRounds(user)).getByRole("radio");
  expect(chip.parentElement).not.toHaveAttribute("title");
  expect(chip).toHaveAccessibleDescription(how);
  await user.hover(chip.parentElement!);
  expect(document.querySelector(".round-buy-card")).toHaveTextContent(/^Round 12/);
  expect(document.querySelector(".round-buy-card")).not.toHaveTextContent(how);
  await user.unhover(chip.parentElement!);
  await waitFor(() => expect(document.querySelector(".round-buy-card")).toBeNull());
  act(() => chip.focus());
  expect(document.querySelector(".round-buy-card")).toHaveTextContent(/^Round 12/);
});

it("gives the saved team the coach's team colour and leaves missing winners and times unknown", async () => {
  const user = openReview(Response.json({
    ...detail,
    game: { ...detail.game, teams: detail.game.teams.map((team) => ({ ...team, rounds_won: null })) },
    rounds: [
      { ...detail.rounds[0], winner_team_id: null, started_at: null },
      detail.rounds[1],
    ],
  }), Response.json({ team_id: "b" }));
  await screen.findByRole("region", { name: "Round player" });
  const rounds = await openRounds(user);
  const unknown = rounds.getByRole("radio", { name: "Round 12, winner unknown" });
  expect(unknown.parentElement).not.toHaveAttribute("data-team");
  await waitFor(() => expect(rounds.getByRole("radio", { name: "Round 13, North" }).parentElement)
    .toHaveAttribute("data-team", "opponent"));
  const legend = within(rounds.getByRole("list", { name: "Team colours" }));
  expect(legend.getByText("South")).toHaveAttribute("data-team", "coach");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("? - ?");
  expect(screen.getByText("Round time missing")).toBeVisible();
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Play" })).toBeDisabled();
});

it("shows the score the service counted after the chosen round, and says when it is unknown", async () => {
  const reason = "An earlier round was not recorded, so the score cannot be counted.";
  const user = openReview(Response.json({
    ...detail,
    rounds: [detail.rounds[0], { ...detail.rounds[1], score_after: null, missing: { score_after: reason } }],
  }));
  await waitForTimeline();
  const score = () => screen.getByRole("complementary", { name: "Round details" }).querySelector<HTMLElement>(".review-roster-score")!;
  // 8 - 4 after round 12 is the service's count: the two rounds in the response could not give it.
  expect(within(score()).getByText("Score after round 12: North 8, South 4")).toHaveClass("sr-only");
  expect([...score().querySelectorAll("b")].map(number => number.textContent)).toEqual(["8", "4"]);

  await pickRound(user, "Round 13, North");
  expect(score()).toHaveTextContent(/^Score unknown$/);
  expect(score()).toHaveAttribute("title", reason);
});

it("distinguishes both teams throughout the review when the saved team is not playing", async () => {
  const user = openReview(Response.json({
    ...detail,
    rounds: [detail.rounds[0], { ...detail.rounds[1], winner_team_id: "b" }],
  }), Response.json({ team_id: "invented-third-team" }));
  const header = within(await screen.findByRole("heading", { level: 1 }));
  await screen.findByRole("region", { name: "Round player" });
  const rounds = await openRounds(user);
  const legend = within(rounds.getByRole("list", { name: "Team colours" }));
  for (const [name, colour, round] of [["North", "coach", 12], ["South", "opponent", 13]] as const) {
    const cell = rounds.getByRole("radio", { name: `Round ${round}, ${name}` });
    await waitFor(() => expect(cell.parentElement).toHaveAttribute("data-team", colour));
    expect(header.getByText(name)).toHaveAttribute("data-team", colour);
    expect(legend.getByText(name)).toHaveAttribute("data-team", colour);
  }
});

it("reports a failed team lookup and still gives the two teams different colours", async () => {
  const user = openReview(Response.json(detail), Response.json({ detail: "Storage unavailable." }, { status: 503 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Team colours didn't load.");
  const legend = within((await openRounds(user)).getByRole("list", { name: "Team colours" }));
  expect(legend.getByText("North")).toHaveAttribute("data-team", "coach");
  expect(legend.getByText("South")).toHaveAttribute("data-team", "opponent");
});

it("reports a plain saved-team 404 when loading the Review colours", async () => {
  openReview(Response.json(detail), new Response("Not found", { status: 404 }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Team colours didn't load. The local match service could not answer. Check that it is running, then try again.",
  );
});

it("shows the service error when the game is unavailable", async () => {
  openReview(Response.json({ detail: "Game not found." }, { status: 404 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Game not found.");
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});

it("shows someone invited the way to their Library for a game not shared with them, not a Try again", async () => {
  openReview(Response.json({ detail: "You can only open the games shared with you." }, { status: 403 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("You can only open the games shared with you.");
  expect(screen.getByRole("link", { name: "Go to Library" })).toHaveAttribute("href", "/library");
  expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
});

type WorkDocument = components["schemas"]["WorkDocument"];
function noDrawings() {
  return Response.json({ detail: "No saved work here yet." }, { status: 404 });
}

function drawingStore() {
  let saved: WorkDocument | undefined;
  let version = 0;
  return vi.fn((options?: RequestInit) => {
    const etag = `"${version}"`;
    if (options?.method === "PUT") {
      const headers = new Headers(options.headers);
      const match = headers.get("If-Match");
      if ((match !== null && (!saved || match !== etag)) || (headers.get("If-None-Match") === "*" && saved)) {
        return Response.json({ detail: "The saved drawings changed before this save." }, { status: 412 });
      }
      saved = JSON.parse(String(options.body)) as WorkDocument;
      version++;
      return new Response(null, { status: 204 });
    }
    return saved ? Response.json(saved, { headers: { ETag: etag } }) : noDrawings();
  });
}

type DrawingRequest = (options?: RequestInit) => Response | Promise<Response>;

async function openEditor(work = vi.fn<DrawingRequest>(drawingStore())) {
  const user = openReview(Response.json(detail), undefined, emptyTimeline, work);
  const tools = within(await screen.findByRole("toolbar", { name: "Drawing tools" }));
  await waitFor(() => expect(tools.getByRole("button", { name: "Pen" })).toBeEnabled());
  const surface = screen.getByRole("group", { name: "Drawing area" });
  const layer = surface.parentElement!;
  const bounds = vi.spyOn(surface, "getBoundingClientRect");
  bounds.mockReturnValue(new DOMRect(20, 10, 400, 400));
  return { user, tools, surface, layer, bounds, work, choose: (name: string) => chooseDrawing(user, name) };
}

/** Picks a tool, a marker, a colour or a line size on the drawing rail, through its pop-up where it has one. */
function drag(surface: Element, from: [number, number], to = from, via?: [number, number]) {
  const pointer = ([clientX, clientY]: [number, number]) => ({ pointerId: 1, button: 0, clientX, clientY });
  fireEvent.pointerDown(surface, pointer(from));
  if (via) fireEvent.pointerMove(surface, pointer(via));
  fireEvent.pointerUp(surface, pointer(to));
}

function lastSave(work: { mock: { calls: [options?: RequestInit][] } }) {
  const write = work.mock.calls.filter(([options]) => options?.method === "PUT").at(-1);
  return write ? JSON.parse(String(write[0]?.body)) as WorkDocument : undefined;
}

const appearancePanel = () => screen.queryByRole("dialog", { name: "Settings" });

/** What the open settings show as the map's look: icons, icon background, player names, callouts and side. */
function chosenAppearance() {
  const panel = within(appearancePanel()!);
  const chosen = (name: string) => within(panel.getByRole("group", { name })).getByRole("button", { pressed: true }).textContent;
  const on = (name: string) => panel.getByRole("switch", { name }).getAttribute("aria-checked") === "true";
  return [chosen("Agent icons"), chosen("Icon background"), on("Player names"), chosen("Callouts"), chosen("View from")];
}

it("changes how the map looks from the settings, the same on every tab with a map", async () => {
  // Invented: one player, at one place.
  const lark = {
    player_id: "lark", name: "Lark", agent: "Sage", team_id: "b", position: { x: 100, y: -2000 },
    at: detail.rounds[0].started_at, previous_event_at: null, alive: true, weapon: null, abilities: null, missing: {},
  };
  const user = openReview(Response.json(detail), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: [lark], events: [],
  } satisfies components["schemas"]["Timeline"]));
  const player = await screen.findByRole("button", { name: /^Lark/ });
  const map = () => screen.getByRole("figure", { name: "Ascent round map" });
  const press = (role: "button" | "switch", name: string, group?: string) => {
    const panel = within(appearancePanel()!);
    return user.click((group ? within(panel.getByRole("group", { name: group })) : panel).getByRole(role, { name }));
  };
  const placeFrom = (side: "attacker" | "defender") => {
    const { x, y } = mapProjection(getMapByName("Ascent")!, side).project(lark.position);
    return `translate(${x} ${y})`;
  };

  // It starts as the prototype does.
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(chosenAppearance()).toEqual(["Medium", "Light", false, "Main", "Attacker side"]);
  expect(player.closest("g")).toHaveAttribute("transform", placeFrom("attacker"));

  await press("button", "Large");
  expect(Number(player.closest("foreignObject")!.getAttribute("width"))).toBeCloseTo(62.4);
  await press("button", "Solid");
  expect(map()).toHaveAttribute("data-icon-background", "solid");
  await press("button", "Defender side");
  expect(player.closest("g")).toHaveAttribute("transform", placeFrom("defender"));
  await press("switch", "Player names");
  expect(map().querySelector(".map-names")).toHaveTextContent("Lark");
  expect(map().querySelector(".map-areas text")).not.toBeNull();
  await press("button", "None", "Callouts");
  // No place is named on the map.
  expect(map().querySelector(".map-areas text")).toBeNull();

  for (const name of ["Utility", "Stats", "Heatmap", "Replay"]) {
    await user.click(screen.getByRole("tab", { name }));
    expect(map()).toHaveAttribute("data-icon-background", "solid");
    expect(map().querySelector(".map-areas text")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Settings" }));
    expect(chosenAppearance()).toEqual(["Large", "Solid", true, "None", "Defender side"]);
  }
});

it("lets the coach pick how players move, and remembers the look in this browser", async () => {
  // Invented: Lark walks east between two recorded places.
  const lark = (second: number, x: number) => ({
    player_id: "lark", name: "Lark", agent: "Sage", team_id: "b", position: { x, y: -2000 }, alive: true,
    at: `2030-01-01T12:00:${String(second).padStart(2, "0")}Z`, previous_event_at: null, weapon: null, abilities: null,
    missing: {},
  });
  const timeline = (number: number) => Response.json({
    game_id: inventedGame.id, round_number: number, missing: {}, alive: [], star_uses: [], players: [lark(0, 100), lark(10, 1100)], events: [],
  } satisfies components["schemas"]["Timeline"]);
  const user = openReview(Response.json(detail), undefined, timeline);
  await screen.findByRole("button", { name: /^Lark/ });
  const map = () => screen.getByRole("figure", { name: "Ascent round map" });
  const movement = () => within(within(appearancePanel()!).getByRole("group", { name: "Player movement" }))
    .getByRole("button", { pressed: true }).textContent;
  await user.click(screen.getByRole("button", { name: "Settings" }));
  expect(movement()).toBe("Smooth");
  expect(within(appearancePanel()!).getByRole("switch", { name: "Travel cones" })).toBeInTheDocument();
  expect(map()).toHaveAttribute("data-movement", "smooth");
  for (const [name, style] of [["Recorded spots", "recorded"], ["Routes", "routes"]]) {
    await user.click(within(appearancePanel()!).getByRole("button", { name }));
    expect(map()).toHaveAttribute("data-movement", style);
    // Only Smooth has a way of travel for a cone to point along.
    expect(within(appearancePanel()!).queryByRole("switch", { name: "Travel cones" })).toBeNull();
  }
  await user.click(within(appearancePanel()!).getByRole("button", { name: "Defender side" }));

  // Opened again in the same browser, the review keeps the look.
  cleanup();
  const again = openReview(Response.json(detail), undefined, timeline);
  await screen.findByRole("button", { name: /^Lark/ });
  expect(map()).toHaveAttribute("data-movement", "routes");
  await again.click(screen.getByRole("button", { name: "Settings" }));
  expect(movement()).toBe("Routes");
  expect(chosenAppearance().at(-1)).toBe("Defender side");
});

it("tells a screen reader on the drawing tools that drawings stay on the round, or on the tab (D-068)", async () => {
  const { tools, user } = await openEditor();
  const toolbar = () => screen.getByRole("toolbar", { name: "Drawing tools" });
  expect(toolbar()).toHaveAccessibleDescription("Drawings stay on this round.");
  expect(tools.getByRole("button", { name: "Pen" })).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "Utility" }));
  expect(toolbar()).toHaveAccessibleDescription("Drawings stay on this tab.");
});

it("closes the settings with the gear, Escape, or a click or the keyboard focus elsewhere", async () => {
  const { choose, layer, surface, user } = await openEditor();
  const button = screen.getByRole("button", { name: "Settings" });
  expect(button).toHaveAttribute("aria-expanded", "false");
  await user.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(appearancePanel()).toHaveFocus();
  await user.click(button);
  expect(appearancePanel()).toBeNull();

  act(() => button.focus());
  await user.keyboard("{Enter}");
  expect(appearancePanel()).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(appearancePanel()).toBeNull();
  expect(button).toHaveFocus();

  await user.click(button);
  fireEvent.pointerDown(screen.getByRole("heading", { name: /^Round \d+/ }));
  expect(appearancePanel()).toBeNull();

  // A click elsewhere still does its job.
  await choose("Arrow");
  await user.click(button);
  drag(surface, [100, 100], [200, 200]);
  expect(appearancePanel()).toBeNull();
  expect(layer.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(1);

  // The Tab key goes through the settings, then on from the gear; Shift and Tab from their start goes back to it.
  await user.click(button);
  await user.tab();
  const callouts = within(within(appearancePanel()!).getByRole("group", { name: "Callouts" }));
  expect(callouts.getByRole("button", { name: "None" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(appearancePanel()).toBeNull();
  expect(button).toHaveFocus();
  await user.click(button);
  // The Map key is closed, so the line that opens it is the last stop.
  act(() => within(appearancePanel()!).getByText("Map key").focus());
  expect(appearancePanel()).toBeVisible();
  await user.tab();
  expect(appearancePanel()).toBeNull();
  expect(button).not.toHaveFocus();
});

it("keeps drawings on their place on the map when the coach turns it, and draws on the turned map", async () => {
  const { choose, layer, surface, user, work } = await openEditor();
  await choose("Pen");
  drag(surface, [120, 110], [220, 210], [170, 160]);
  const line = () => layer.querySelectorAll('[data-drawing="Pen"]');
  expect(line()[0]).toHaveAttribute("points", "256,256 384,384 512,512");
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(within(appearancePanel()!).getByRole("button", { name: "Defender side" }));
  expect(line()[0]).toHaveAttribute("points", "768,768 640,640 512,512");

  // The same stroke on the turned map is at the opposite place in the game.
  drag(surface, [120, 110], [220, 210], [170, 160]);
  const view = mapProjection(getMapByName("Ascent")!, "defender");
  await waitFor(() => expect(lastSave(work)?.content).toMatchObject([
    {}, { points: [view.unproject({ x: 256, y: 256 }), view.unproject({ x: 384, y: 384 }), view.unproject({ x: 512, y: 512 })] },
  ]));
  expect(line()[1]).toHaveAttribute("points", "256,256 384,384 512,512");
});

// Redo has no button, only the keyboard, as in the prototype. It presses the keys wherever focus is.
async function redo(editor: Pick<Awaited<ReturnType<typeof openEditor>>, "user">) {
  await editor.user.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
}

it("offers the prototype's rail: the tools and a marker, then the colour, the line size, Undo and Clear drawings", async () => {
  const { tools, user } = await openEditor();
  expect(tools.getAllByRole("button").map(button => button.getAttribute("aria-label"))).toEqual([
    "Move", "Pen", "Arrow", "Text", "Marker", "Erase", expect.stringMatching(/^Colour: /), expect.stringMatching(/^Line size: /),
    "Undo", "Clear drawings",
  ]);
  expect(screen.queryByRole("button", { name: "Redo" })).not.toBeInTheDocument();
  // The six markers are in the Marker pop-up, with the label they take.
  await user.click(tools.getByRole("button", { name: "Marker" }));
  const markers = within(screen.getByRole("dialog", { name: "Markers" }));
  expect(markers.getAllByRole("button").map(button => button.textContent)).toEqual(["Spike", "Vision", "Danger", "Unsure", "Star", "Flag"]);
  expect(markers.getByRole("textbox", { name: "Marker label" })).toBeInTheDocument();
  // Esc closes the pop-up back to its button, and up and down move along the rail, as in any toolbar.
  await user.keyboard("{Escape}");
  expect(tools.getByRole("button", { name: "Marker" })).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  expect(tools.getByRole("button", { name: "Erase" })).toHaveFocus();
});

it("ends a pen line where it was when the map changes size under it, with no line drawn across", async () => {
  const { choose, layer, surface, bounds, work } = await openEditor();
  await choose("Pen");
  const pointer = ([clientX, clientY]: [number, number]) => ({ pointerId: 1, button: 0, clientX, clientY });
  fireEvent.pointerDown(surface, pointer([100, 100]));
  fireEvent.pointerMove(surface, pointer([115, 110]));
  fireEvent.pointerMove(surface, pointer([130, 120]));
  // The person followed zooms in, or the tablet is turned: the same spot on screen is another spot on the map.
  bounds.mockReturnValue(new DOMRect(-300, -300, 1000, 1000));
  fireEvent.pointerMove(surface, pointer([136, 124]));
  fireEvent.pointerMove(surface, pointer([150, 130]));
  fireEvent.pointerUp(surface, pointer([150, 130]));
  const points = layer.querySelector('polyline[data-drawing="Pen"]')!.getAttribute("points")!.split(" ")
    .map(point => point.split(",").map(Number));
  const steps = points.slice(1).map(([x, y], index) => Math.hypot(x - points[index][0], y - points[index][1]));
  expect(points).toHaveLength(3);
  expect(Math.max(...steps)).toBeLessThan(60);
  await waitFor(() => expect(lastSave(work)?.content).toMatchObject([{ kind: "Pen", points: Array(3).fill(expect.any(Object)) }]));
});

it.each([
  ["Pen", "polyline", 3], ["Arrow", "polyline", 2],
])("draws %s using the mouse, selected size and color", async (tool, element, pointCount) => {
  const { choose, layer, surface, work } = await openEditor();
  await choose(tool);
  await choose("Thick");
  await choose("Teal");
  drag(surface, [100, 100], [180, 150], [130, 130]);
  const mark = layer.querySelector(`${element}[data-drawing="${tool}"]`);
  expect(mark).toHaveAttribute("stroke", "#13ebc9");
  expect(mark).toHaveAttribute("stroke-width", "9");
  const content = [{ id: expect.any(String), kind: tool, colour: "Teal", size: "Thick", points: expect.any(Array), place: "Replay:12" }];
  await waitFor(() => expect(lastSave(work)?.content).toEqual(content));
  expect(lastSave(work)?.content).toMatchObject([{ points: Array(pointCount).fill(expect.any(Object)) }]);
});

it("moves a mark, erases with a mouse swipe, and supports Undo, keyboard Redo and Clear", async () => {
  const { choose, layer, surface, user, work } = await openEditor();
  await choose("Arrow");
  drag(surface, [100, 100], [180, 100]);
  let line = layer.querySelector('[data-drawing="Arrow"]')!;
  const original = line.getAttribute("points");
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));
  const [created] = lastSave(work)?.content as { id: string; points: unknown }[];

  await choose("Move");
  drag(line, [140, 100], [160, 150]);
  line = layer.querySelector('[data-drawing="Arrow"]')!;
  const moved = line.getAttribute("points");
  expect(moved).not.toEqual(original);
  await waitFor(() => expect(lastSave(work)?.content).not.toEqual([created]));
  expect(lastSave(work)?.content).toMatchObject([{ id: created.id }]);

  await choose("Erase");
  drag(surface, [155, 120], [155, 180]);
  expect(layer.querySelector('[data-drawing="Arrow"]')).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(layer.querySelector('[data-drawing="Arrow"]')).toHaveAttribute("points", moved);
  await redo({ user });
  expect(layer.querySelector('[data-drawing="Arrow"]')).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await user.click(screen.getByRole("button", { name: "Clear drawings" }));
  expect(layer.querySelector('[data-drawing="Arrow"]')).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(layer.querySelector('[data-drawing="Arrow"]')).toHaveAttribute("points", moved);
});

it("keeps focus in the review when Undo or Clear disables itself, so the keyboard can still undo and redo", async () => {
  const { choose, layer, surface, user } = await openEditor();
  const mark = () => layer.querySelector('[data-drawing="Pen"]');
  await choose("Pen");
  drag(surface, [100, 100], [180, 150], [130, 130]);
  expect(mark()).toBeInTheDocument();

  // Undo is the only way to focus here and it has nothing left to undo afterwards. Redo has no button.
  const undo = screen.getByRole("button", { name: "Undo" });
  await user.click(undo);
  expect(undo).toBeDisabled();
  expect(mark()).not.toBeInTheDocument();
  expect(surface).toHaveFocus();
  await redo({ user });
  expect(mark()).toBeInTheDocument();

  // Clear disables itself too. The keyboard still undoes it.
  const clear = screen.getByRole("button", { name: "Clear drawings" });
  await user.click(clear);
  expect(clear).toBeDisabled();
  expect(mark()).not.toBeInTheDocument();
  expect(surface).toHaveFocus();
  await user.keyboard("{Control>}z{/Control}");
  expect(mark()).toBeInTheDocument();

  // Undo that stays enabled keeps focus, so pressing it again with the keyboard works.
  drag(surface, [200, 100], [260, 150]);
  await user.click(undo);
  expect(undo).toBeEnabled();
  expect(undo).toHaveFocus();
});

it("moves focus back to the map when the keyboard disables the focused Undo or Clear, so Redo still works", async () => {
  const { choose, layer, surface, user } = await openEditor();
  const marks = () => layer.querySelectorAll('[data-drawing="Pen"]').length;
  await choose("Pen");
  drag(surface, [100, 100], [180, 150], [130, 130]);
  drag(surface, [200, 100], [260, 150], [230, 130]);
  const undo = screen.getByRole("button", { name: "Undo" });
  await user.click(undo);
  expect(undo).toBeEnabled();
  expect(undo).toHaveFocus();

  // Ctrl+Z on the focused Undo takes its last step, not a click, and disables it.
  await user.keyboard("{Control>}z{/Control}");
  expect(undo).toBeDisabled();
  expect(marks()).toBe(0);
  expect(surface).toHaveFocus();
  await redo({ user });
  expect(marks()).toBe(1);
  await redo({ user });
  expect(marks()).toBe(2);

  // Clear pressed with the keyboard, and Clear emptied by Ctrl+Z, both disable it while it has focus.
  const clear = screen.getByRole("button", { name: "Clear drawings" });
  clear.focus();
  await user.keyboard("{Enter}");
  expect(clear).toBeDisabled();
  expect(surface).toHaveFocus();
  await user.keyboard("{Control>}z{/Control}");
  expect(marks()).toBe(2);
  await user.keyboard("{Control>}z{/Control}{Control>}z{/Control}");
  expect(marks()).toBe(0);
  clear.focus();
  await redo({ user });
  expect(clear).toBeEnabled();
  clear.focus();
  await user.keyboard("{Control>}z{/Control}");
  expect(clear).toBeDisabled();
  expect(surface).toHaveFocus();
});

it("erases the line, not a marker, when the click is only near the marker's label", async () => {
  const { choose, layer, surface } = await openEditor();
  // The surface maps 400 screen pixels onto 1024 map units, starting at (20, 10).
  const at = (x: number, y: number): [number, number] => [20 + x * 400 / 1024, 10 + y * 400 / 1024];
  await choose("Arrow");
  drag(surface, at(266, 492), at(456, 492));
  await choose("Star");
  drag(surface, at(256, 512));
  expect(layer.querySelector('[data-drawing="Star"]')).toHaveTextContent("Star");

  // 30 units right of the Star and 20 above it: on the line, inside the label's box, outside its plate.
  await choose("Erase");
  drag(surface, at(286, 492));
  expect(layer.querySelector('[data-drawing="Arrow"]')).not.toBeInTheDocument();
  expect(layer.querySelector('[data-drawing="Star"]')).toBeInTheDocument();

  drag(surface, at(290, 512));
  expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument();
});

// Lets a test give the map a size, so hit distances scale as they do in the browser. As in the browser, every
// observer of the map (its area names and the drawings) hears of the new size.
function observeResize() {
  const observing = new Set<FakeResizeObserver>();
  class FakeResizeObserver {
    callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) { this.callback = callback; }
    observe() { observing.add(this); }
    unobserve() { observing.delete(this); }
    disconnect() { observing.delete(this); }
  }
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  return (width: number, height: number) => act(() => {
    for (const observer of observing) {
      observer.callback([{ contentRect: new DOMRect(0, 0, width, height) } as ResizeObserverEntry],
        observer as unknown as ResizeObserver);
    }
  });
}

it("erases the line under the pointer, not a newer line close beside it", async () => {
  const resize = observeResize();
  const { choose, layer, surface } = await openEditor();
  resize(400, 400);
  await choose("Arrow");
  await choose("Thin");
  drag(surface, [100, 100], [200, 100]);
  drag(surface, [100, 106], [200, 106]);
  const [, newer] = layer.querySelectorAll('[data-drawing="Arrow"]');
  const newerPoints = newer.getAttribute("points");

  await choose("Erase");
  drag(surface, [150, 100]);
  const left = layer.querySelectorAll('[data-drawing="Arrow"]');
  expect(left).toHaveLength(1);
  expect(left[0]).toHaveAttribute("points", newerPoints);
});

/** What the erase area tells screen readers. */
const erasedNote = () => document.querySelector<HTMLElement>(".draw-erased")!;

/** An editor with a text note on the map, and the erase area laid out in the map's bottom-left corner. */
async function openEditorWithNote() {
  const editor = await openEditor();
  const area = document.querySelector<HTMLElement>(".draw-erase")!;
  vi.spyOn(area, "getBoundingClientRect").mockReturnValue(new DOMRect(36, 350, 150, 50));
  await editor.choose("Text");
  drag(editor.surface, [125, 100]);
  await editor.user.type(screen.getByRole("textbox", { name: "Map text" }), "smoke here{Enter}");
  await editor.choose("Move");
  await waitFor(() => expect(lastSave(editor.work)?.content).toHaveLength(1));
  const pointer = ([clientX, clientY]: [number, number]) => ({ pointerId: 1, button: 0, clientX, clientY });
  return { ...editor, area, pointer, note: () => within(editor.layer).queryByText("smoke here") };
}

it("shows the erase area only while a note is carried, and lights it up over the area", async () => {
  const { surface, area, pointer, note } = await openEditorWithNote();
  expect(area).toHaveTextContent("Drop to erase");
  expect(area).toHaveAttribute("data-shown", "false");

  fireEvent.pointerDown(surface, pointer([125, 100]));
  // Picked up, but not moved yet: a click on a note shows nothing.
  expect(area).toHaveAttribute("data-shown", "false");
  fireEvent.pointerMove(surface, pointer([160, 140]));
  expect(area).toHaveAttribute("data-shown", "true");
  expect(area).toHaveAttribute("data-over", "false");
  fireEvent.pointerMove(surface, pointer([100, 370]));
  expect(area).toHaveAttribute("data-over", "true");
  fireEvent.pointerMove(surface, pointer([300, 200]));
  expect(area).toHaveAttribute("data-over", "false");

  fireEvent.pointerMove(surface, pointer([125, 100]));
  expect(area).toHaveAttribute("data-shown", "true");

  // The area goes when the drag is cancelled, and the note stays.
  fireEvent.pointerCancel(surface, pointer([300, 200]));
  expect(area).toHaveAttribute("data-shown", "false");
  expect(note()).toBeInTheDocument();
});

it("erases a note dropped on the erase area, tells screen readers, and Undo brings it back", async () => {
  const { surface, area, pointer, note, work, user } = await openEditorWithNote();
  fireEvent.pointerDown(surface, pointer([125, 100]));
  fireEvent.pointerMove(surface, pointer([100, 370]));
  fireEvent.pointerUp(surface, pointer([100, 370]));
  expect(note()).not.toBeInTheDocument();
  expect(area).toHaveAttribute("data-shown", "false");
  expect(erasedNote()).toHaveTextContent('Erased the note "smoke here". Undo brings it back.');
  await waitFor(() => expect(lastSave(work)?.content).toEqual([]));

  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(note()).toBeInTheDocument();
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));
  expect(erasedNote()).toBeEmptyDOMElement();
  fireEvent.pointerDown(surface, pointer([125, 100]));
  fireEvent.pointerMove(surface, pointer([100, 370]));
  fireEvent.pointerUp(surface, pointer([100, 370]));
  expect(erasedNote()).toHaveTextContent('Erased the note "smoke here". Undo brings it back.');
});

it("does not repeat a previous erase when another note is carried back to its starting point", async () => {
  const { surface, pointer, user, choose, layer } = await openEditorWithNote();
  await choose("Text");
  drag(surface, [300, 200]);
  await user.type(screen.getByRole("textbox", { name: "Map text" }), "hold here{Enter}");
  await choose("Move");
  fireEvent.pointerDown(surface, pointer([125, 100]));
  fireEvent.pointerMove(surface, pointer([100, 370]));
  fireEvent.pointerUp(surface, pointer([100, 370]));
  expect(erasedNote()).toHaveTextContent('Erased the note "smoke here".');
  fireEvent.pointerDown(surface, pointer([300, 200]));
  fireEvent.pointerMove(surface, pointer([250, 180]));
  expect(erasedNote()).toBeEmptyDOMElement();
  fireEvent.pointerMove(surface, pointer([300, 200]));
  fireEvent.pointerUp(surface, pointer([300, 200]));
  expect(within(layer).getByText("hold here")).toBeVisible();
  expect(erasedNote()).toBeEmptyDOMElement();
});

it("moves a note dropped anywhere else, and takes any drawing to the erase area, not only notes", async () => {
  const { surface, layer, pointer, note, work, choose } = await openEditorWithNote();
  fireEvent.pointerDown(surface, pointer([125, 100]));
  fireEvent.pointerMove(surface, pointer([300, 200]));
  fireEvent.pointerUp(surface, pointer([300, 200]));
  expect(note()).toBeInTheDocument();
  await waitFor(() => expect(lastSave(work)?.content).toMatchObject([{ kind: "Text", label: "smoke here" }]));
  expect(erasedNote()).toBeEmptyDOMElement();

  await choose("Arrow");
  drag(surface, [100, 300], [200, 300]);
  await choose("Move");
  expect(layer.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(1);
  fireEvent.pointerDown(surface, pointer([150, 300]));
  fireEvent.pointerMove(surface, pointer([100, 370]));
  fireEvent.pointerUp(surface, pointer([100, 370]));
  expect(layer.querySelector('[data-drawing="Arrow"]')).not.toBeInTheDocument();
  expect(note()).toBeInTheDocument();
  expect(erasedNote()).toHaveTextContent("Erased the arrow.");
});

it("keeps a marker on the map when it is dragged by its label past the edge", async () => {
  const resize = observeResize();
  const { choose, layer, surface, work } = await openEditor();
  resize(400, 400);
  await choose("Star");
  drag(surface, [90, 200]);
  const iconX = () => Number(/translate\(([-\d.]+) /.exec(
    layer.querySelector('[data-drawing="Star"] [data-marker-icon]')!.getAttribute("transform")!)![1]);
  expect(iconX()).toBeCloseTo(70 * 1024 / 400);

  // The label sits to the right of the Star, so the Star would leave the map before the pointer does.
  // The drag stops with the whole icon on the map, its centre one icon radius from the edge.
  await choose("Move");
  drag(surface, [130, 200], [25, 200]);
  expect(iconX()).toBeCloseTo(12 * 1024 / 400);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("erases only the line a swipe follows, not the line beside it", async () => {
  const resize = observeResize();
  const { choose, layer, surface } = await openEditor();
  resize(400, 400);
  await choose("Arrow");
  await choose("Thin");
  drag(surface, [100, 100], [200, 100]);
  drag(surface, [100, 106], [200, 106]);
  const besidePoints = layer.querySelectorAll('[data-drawing="Arrow"]')[1].getAttribute("points");

  await choose("Erase");
  drag(surface, [110, 100], [190, 100], [150, 100]);
  const left = layer.querySelectorAll('[data-drawing="Arrow"]');
  expect(left).toHaveLength(1);
  expect(left[0]).toHaveAttribute("points", besidePoints);
});

it("does not erase along the edge where an eraser swipe leaves the map", async () => {
  const { choose, layer, surface, work } = await openEditor();
  await choose("Arrow");
  drag(surface, [20, 110], [20, 310]);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));
  const saves = () => work.mock.calls.filter(([options]) => options?.method === "PUT").length;
  const before = saves();

  // The swipe starts above the line on the map, leaves it to the left and runs down outside, past the line.
  await choose("Erase");
  const pointer = ([clientX, clientY]: [number, number]) => ({ pointerId: 1, button: 0, clientX, clientY });
  fireEvent.pointerDown(surface, pointer([40, 50]));
  fireEvent.pointerMove(surface, pointer([5, 50]));
  fireEvent.pointerMove(surface, pointer([5, 360]));
  fireEvent.pointerUp(surface, pointer([5, 360]));

  expect(layer.querySelector('[data-drawing="Arrow"]')).toBeInTheDocument();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(saves()).toBe(before);
});

it("keeps empty eraser clicks and swipes out of the save and Undo history", async () => {
  const { choose, layer, surface, user, work } = await openEditor();
  await choose("Arrow");
  drag(surface, [100, 100], [200, 100]);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));

  await choose("Erase");
  await act(async () => {
    drag(surface, [300, 250]);
    drag(surface, [300, 250], [350, 250]);
  });
  expect.soft(work.mock.calls.filter(([options]) => options?.method === "PUT")).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(layer.querySelector('[data-drawing="Arrow"]')).not.toBeInTheDocument();
  await waitFor(() => expect(lastSave(work)?.content).toEqual([]));
});

it("places a marker's whole icon on the map when the click is at the edge", async () => {
  const resize = observeResize();
  const { choose, layer, surface } = await openEditor();
  resize(400, 400);
  await choose("Flag");
  drag(surface, [22, 408]);
  const [x, y] = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(
    layer.querySelector('[data-drawing="Flag"] [data-marker-icon]')!.getAttribute("transform")!)!.slice(1).map(Number);
  expect(x).toBeCloseTo(12 * 1024 / 400);
  expect(y).toBeCloseTo(1024 - 12 * 1024 / 400);
});

it("keeps an edge marker's whole icon on the map after shrinking it", async () => {
  const resize = observeResize();
  const { choose, layer, surface, bounds, work } = await openEditor();
  resize(400, 400);
  await choose("Star");
  drag(surface, [20, 210]);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));
  const icon = layer.querySelector('[data-drawing="Star"] [data-marker-icon]')!;
  const radius = Number(icon.querySelector("circle")?.getAttribute("r"));
  const iconX = () => {
    const [x, scale] = /translate\(([-\d.]+) [-\d.]+\) scale\(([-\d.]+)\)/.exec(icon.getAttribute("transform")!)!.slice(1).map(Number);
    return x / scale;
  };
  expect(iconX()).toBeCloseTo(radius);

  bounds.mockReturnValue(new DOMRect(20, 10, 200, 200));
  resize(200, 200);
  expect(iconX()).toBeGreaterThanOrEqual(radius);
  expect(work.mock.calls.filter(([options]) => options?.method === "PUT")).toHaveLength(1);

  await choose("Move");
  drag(surface, [43, 110], [53, 110]);
  expect(iconX()).toBeCloseTo(radius + 10);
});

// Line, Rectangle and Circle are no longer tools, but drawings saved with them still open.
const savedShapeDocument = (view: ReturnType<typeof mapProjection>) => {
  const at = (x: number, y: number) => view.unproject({ x, y });
  const style = { colour: "Teal", size: "Medium" };
  return { schema_version: 2, updated_at: "2030-01-01T12:00:00Z", content: [
    { id: "old-line", kind: "Line", ...style, points: [at(600, 100), at(800, 100)] },
    { id: "old-rectangle", kind: "Rectangle", ...style, points: [at(200, 200), at(400, 300)] },
    { id: "old-circle", kind: "Circle", ...style, points: [at(500, 700), at(600, 700)] },
  ] };
};

async function openSavedShapes() {
  const resize = observeResize();
  const store = drawingStore();
  store({ method: "PUT", body: JSON.stringify(savedShapeDocument(mapProjection(getMapByName("Ascent")!, "attacker"))) });
  const editor = await openEditor(vi.fn<DrawingRequest>(options => store(options)));
  resize(400, 400);
  // The surface maps 400 screen pixels onto 1024 map units, starting at (20, 10).
  const at = (x: number, y: number): [number, number] => [20 + x * 400 / 1024, 10 + y * 400 / 1024];
  return { ...editor, at };
}

it("still draws a saved line, rectangle and circle, though they are no longer tools", async () => {
  const { layer, tools } = await openSavedShapes();
  await waitFor(() => expect(layer.querySelector('[data-drawing="Line"]')).toBeInTheDocument());
  expect(layer.querySelector('polyline[data-drawing="Line"]')).toHaveAttribute("stroke", "#13ebc9");
  // Saved in game units, so a corner comes back on the board to within rounding.
  const corners = layer.querySelector('polyline[data-drawing="Rectangle"]')!.getAttribute("points")!.split(" ")
    .map(corner => corner.split(",").map(Number));
  expect(corners).toEqual([[200, 200], [400, 200], [400, 300], [200, 300], [200, 200]]
    .map(corner => corner.map(value => expect.closeTo(value, 6))));
  const circle = layer.querySelector('circle[data-drawing="Circle"]')!;
  expect(Number(circle.getAttribute("r"))).toBeCloseTo(100, 6);
  expect(Number(circle.getAttribute("cx"))).toBeCloseTo(500, 6);
  for (const name of ["Line", "Rectangle", "Circle"]) expect(tools.queryByRole("button", { name })).not.toBeInTheDocument();
});

it("moves and erases saved lines, rectangles and circles", async () => {
  const { choose, layer, surface, at, work } = await openSavedShapes();
  await waitFor(() => expect(layer.querySelector('[data-drawing="Circle"]')).toBeInTheDocument());
  const before = ["Line", "Rectangle", "Circle"].map(kind => layer.querySelector(`[data-drawing="${kind}"]`)!.outerHTML);

  await choose("Move");
  drag(surface, at(300, 200), at(340, 240));
  drag(surface, at(700, 100), at(700, 140));
  drag(surface, at(600, 700), at(640, 700));
  const moved = ["Line", "Rectangle", "Circle"].map(kind => layer.querySelector(`[data-drawing="${kind}"]`)!.outerHTML);
  moved.forEach((html, index) => expect(html).not.toBe(before[index]));
  await waitFor(() => expect(lastSave(work)?.content).toMatchObject([{ id: "old-line" }, { id: "old-rectangle" }, { id: "old-circle" }]));

  await choose("Erase");
  drag(surface, at(700, 140));
  drag(surface, at(340, 240));
  drag(surface, at(640, 700));
  await waitFor(() => expect(lastSave(work)?.content).toEqual([]));
  expect(layer.querySelector("[data-drawing]")).not.toBeInTheDocument();
});

it("limits a saved circle's visible outline when it is dragged by its top", async () => {
  const { choose, layer, surface, at } = await openSavedShapes();
  await waitFor(() => expect(layer.querySelector('[data-drawing="Circle"]')).toBeInTheDocument());
  await choose("Move");
  drag(surface, at(500, 600), at(1000, 600));
  const moved = layer.querySelector('[data-drawing="Circle"]')!;
  const halfStroke = Number(moved.getAttribute("stroke-width")) / 2;
  expect(halfStroke).toBeGreaterThan(0);
  expect(Number(moved.getAttribute("cx")) + Number(moved.getAttribute("r")) + halfStroke).toBeCloseTo(1024);
});

it("keeps the whole arrowhead on the map when moving an arrow to the edge", async () => {
  const { choose, layer, surface } = await openEditor();
  const outline = () => layer.querySelector('[data-drawing="Arrow"]')!.getAttribute("points")!;
  await choose("Arrow");
  drag(surface, [220, 150], [220, 250]);
  const before = outline();

  await choose("Move");
  drag(surface, [220, 200], [420, 200]);
  expect(outline()).not.toBe(before);
  const points = outline().split(" ").map(point => point.split(",").map(Number));
  // The line's round ends reach half its width past each point.
  const halfStroke = Number(layer.querySelector('[data-drawing="Arrow"]')!.getAttribute("stroke-width")) / 2;
  expect(halfStroke).toBeGreaterThan(0);
  expect(Math.max(...points.map(([x]) => x)) + halfStroke).toBeCloseTo(MAP_SIZE);
  for (const coordinate of points.flat()) {
    expect(coordinate - halfStroke).toBeGreaterThanOrEqual(-1e-9);
    expect(coordinate + halfStroke).toBeLessThanOrEqual(MAP_SIZE + 1e-9);
  }
});

it("keeps a new arrow's whole head on the map when it runs along the top edge", async () => {
  const { choose, layer, surface } = await openEditor();
  await choose("Arrow");
  await choose("Thick");
  drag(surface, [120, 10], [320, 10]);
  const arrow = layer.querySelector('[data-drawing="Arrow"]')!;
  const halfStroke = Number(arrow.getAttribute("stroke-width")) / 2;
  const points = arrow.getAttribute("points")!.split(" ").map(point => point.split(",").map(Number));
  expect(Math.min(...points.map(([, y]) => y)) - halfStroke).toBeCloseTo(0);
  for (const coordinate of points.flat()) {
    expect(coordinate - halfStroke).toBeGreaterThanOrEqual(-1e-9);
    expect(coordinate + halfStroke).toBeLessThanOrEqual(MAP_SIZE + 1e-9);
  }
});

it("keeps a Thick arrow drawn from one edge to the other on the map", async () => {
  const { choose, layer, surface } = await openEditor();
  await choose("Arrow");
  await choose("Thick");
  drag(surface, [20, 210], [420, 210]);
  const line = layer.querySelector('[data-drawing="Arrow"]')!;
  const halfStroke = Number(line.getAttribute("stroke-width")) / 2;
  const [[x1], [x2]] = line.getAttribute("points")!.split(" ").map(point => point.split(",").map(Number));
  expect(x1).toBeCloseTo(halfStroke);
  expect(x2).toBeCloseTo(MAP_SIZE - halfStroke);
});

it("keeps a Thick pen line drawn along the edge on the map", async () => {
  const { choose, layer, surface } = await openEditor();
  await choose("Pen");
  await choose("Thick");
  drag(surface, [20, 110], [20, 310], [20, 210]);
  const pen = layer.querySelector('[data-drawing="Pen"]')!;
  const halfStroke = Number(pen.getAttribute("stroke-width")) / 2;
  const xs = pen.getAttribute("points")!.split(" ").map(point => Number(point.split(",")[0]));
  expect(xs).toHaveLength(3);
  for (const x of xs) expect(x).toBeCloseTo(halfStroke);
});

it("lets the pointer through the empty space around a marker label", async () => {
  const { choose, layer, surface } = await openEditor();
  await choose("Star");
  drag(surface, [120, 210]);
  const label = layer.querySelector('[data-drawing="Star"] [data-drawing-label]')!;
  expect(label).toHaveAttribute("pointer-events", "none");
  expect(label.querySelector("span")).toHaveStyle({ pointerEvents: "auto" });
});

it("aims Vision right when a rightward drag starts next to the left edge", async () => {
  const resize = observeResize();
  const { choose, layer, surface } = await openEditor();
  resize(400, 400);
  await choose("Vision");
  drag(surface, [22, 210], [30, 210]);
  const icon = layer.querySelector('[data-drawing="Vision"] [data-marker-icon]')!;
  expect(Number(icon.getAttribute("transform")?.match(/^translate\(([^ ]+)/)?.[1])).toBeCloseTo(12 * MAP_SIZE / 400);
  const rotation = Number(icon.firstElementChild?.nextElementSibling?.getAttribute("transform")?.match(/^rotate\(([^)]+)\)$/)?.[1]);
  expect(rotation).toBeCloseTo(90);
});

it("moves a Vision marker that is aimed at the edge of the map", async () => {
  const resize = observeResize();
  const { choose, layer, surface } = await openEditor();
  resize(400, 400);
  await choose("Vision");
  drag(surface, [220, 210], [420, 210]);
  const iconX = () => Number(/translate\(([-\d.]+) /.exec(
    layer.querySelector('[data-drawing="Vision"] [data-marker-icon]')!.getAttribute("transform")!)![1]);
  expect(iconX()).toBeCloseTo(512);

  // Its aim sits on the right edge, but only the icon has to stay on the map.
  await choose("Move");
  drag(surface, [220, 210], [240, 210]);
  expect(iconX()).toBeCloseTo(512 + 20 * 1024 / 400);
});

// Where a Vision marker is on the board: its icon's centre, its aim handle, and the far ends of its cone.
function visionOn(layer: Element) {
  const mark = layer.querySelector('[data-drawing="Vision"]')!;
  const [x, y] = mark.querySelector("[data-marker-icon]")!.getAttribute("transform")!.match(/translate\(([-\d.]+) ([-\d.]+)\)/)!
    .slice(1).map(Number);
  const cone = mark.querySelector("[data-vision-cone]")!.getAttribute("points")!.split(" ").slice(1)
    .map(point => point.split(",").map(Number));
  const handle = layer.querySelector("[data-vision-handle]")?.getAttribute("transform")
    ?.match(/translate\(([-\d.]+) ([-\d.]+)\)/)?.slice(1).map(Number);
  const bearing = (point: number[]) => (Math.atan2(point[1] - y, point[0] - x) * 180 / Math.PI + 450) % 360;
  const [first, last] = [cone[0], cone.at(-1)!];
  // Between the cone's two edges. Without walls every ray has the same reach.
  const middle = [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2];
  const width = (bearing(last) - bearing(first) + 360) % 360;
  return { x, y, cone, handle, looks: bearing(middle) % 360, width };
}

// Client pixels on the invented 400 by 400 board at (20, 10), for a board point.
const onScreen = ([x, y]: number[]): [number, number] => [20 + x * 400 / MAP_SIZE, 10 + y * 400 / MAP_SIZE];

it("places a Vision cone with a click, looking straight up, wide as the chosen size", async () => {
  const { choose, layer, surface, work } = await openEditor();
  await choose("Vision");
  expect(screen.getByText(/Click where they stand/)).toBeInTheDocument();
  await choose("Thick");
  drag(surface, [220, 210]);
  const cone = visionOn(layer);
  expect(cone.x).toBeCloseTo(512);
  expect(cone.looks).toBeCloseTo(0, 0);
  expect(cone.width).toBeCloseTo(103, 0);
  // With no map picture to find walls, the cone reaches a set distance.
  for (const end of cone.cone) expect(Math.hypot(end[0] - cone.x, end[1] - cone.y)).toBeLessThanOrEqual(320.01);
  await waitFor(() => expect(lastSave(work)?.content).toMatchObject([
    { kind: "Vision", size: "Thick", points: [expect.any(Object), expect.any(Object)] },
  ]));
  // Thin and Medium give narrower cones.
  for (const [size, width] of [["Thin", 30], ["Medium", 60]] as const) {
    await choose("Erase");
    drag(surface, onScreen([cone.x, cone.y]));
    await choose("Vision");
    await choose(size);
    drag(surface, [220, 210]);
    expect(visionOn(layer).width).toBeCloseTo(width, 0);
  }
});

it("aims a Vision cone the way a placing drag goes", async () => {
  const { choose, layer, surface } = await openEditor();
  await choose("Vision");
  drag(surface, [220, 210], [220, 300], [260, 250]);
  expect(visionOn(layer).looks).toBeCloseTo(180, 0);
});

it("rotates a Vision marker and its aim with the board when the viewing side changes", async () => {
  const { choose, layer, surface, user } = await openEditor();
  await choose("Vision");
  drag(surface, [180, 190]);
  const before = visionOn(layer);
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(within(appearancePanel()!).getByRole("button", { name: "Defender side" }));
  const after = visionOn(layer);
  expect(after.x).toBeCloseTo(MAP_SIZE - before.x);
  expect(after.y).toBeCloseTo(MAP_SIZE - before.y);
  expect(after.looks).toBeCloseTo(180, 0);
});

it("keeps a Vision handle on the board and draggable even when the marker faces the near edge", async () => {
  const resize = observeResize();
  const { choose, layer, surface } = await openEditor();
  resize(400, 400);
  await choose("Vision");
  drag(surface, [220, 30]);
  await choose("Move");
  const placed = visionOn(layer);
  const handle = onScreen(placed.handle!);
  expect(handle[1]).toBeGreaterThanOrEqual(10 + 7);
  expect(Math.hypot(handle[0] - 220, handle[1] - 30)).toBeGreaterThan(12 + 7);
  drag(surface, handle, [220, 130]);
  expect(visionOn(layer).looks).toBeCloseTo(180, 0);
});

it("turns a relocated Vision handle gradually from the saved aim", async () => {
  const resize = observeResize();
  const { choose, layer, surface } = await openEditor();
  resize(400, 400);
  await choose("Vision");
  drag(surface, [120, 30]);
  await choose("Move");
  const handle = onScreen(visionOn(layer).handle!);
  expect(handle[0]).toBeCloseTo(120 + 48);
  drag(surface, handle, [handle[0], handle[1] - 1]);
  const angle = Number(screen.getByRole("slider", { name: "Aim Vision" }).getAttribute("aria-valuenow"));
  expect(Math.min(angle, 360 - angle)).toBeLessThan(2);
});

it.each([120, 320])("turns a displaced handle consistently towards a sideways drag from x=%i", async x => {
  const resize = observeResize();
  const { choose, layer, surface } = await openEditor();
  resize(400, 400);
  await choose("Vision");
  drag(surface, [x, 30]);
  await choose("Move");
  const [startX, clientY] = onScreen(visionOn(layer).handle!);
  const direction = x < 220 ? -1 : 1;
  const pointer = (pixels: number) => ({ pointerId: 1, button: 0, clientX: startX + direction * pixels, clientY });
  const slider = screen.getByRole("slider", { name: "Aim Vision" });
  fireEvent.pointerDown(surface, pointer(0));
  let previous = 0;
  for (const pixels of [12, 24, 36, 48, 60, 72]) {
    fireEvent.pointerMove(surface, pointer(pixels));
    const turn = (direction * Number(slider.getAttribute("aria-valuenow")) + 360) % 360;
    expect(turn).toBeGreaterThan(previous);
    expect(turn).toBeLessThan(90);
    previous = turn;
  }
  fireEvent.pointerUp(surface, pointer(72));
  expect((direction * Number(slider.getAttribute("aria-valuenow")) + 360) % 360).toBe(previous);
});

it("moves a resized Vision cone down its narrow strip of floor without shifting it sideways", async () => {
  const resize = observeResize();
  const floor = { size: 512, alpha: new Uint8ClampedArray(512 * 512) };
  // The practice board turns Ascent clockwise, so the bottom strip appears on the left.
  floor.alpha.fill(255, (floor.size - 18) * floor.size);
  vi.spyOn(mapFloor, "useMapFloor").mockReturnValue(floor);
  const { choose, layer, surface, bounds } = await openEditor();
  bounds.mockReturnValue(new DOMRect(20, 10, 512, 512));
  resize(512, 512);
  await choose("Vision");
  drag(surface, [32, 110], [32, 150]);
  await choose("Move");
  bounds.mockReturnValue(new DOMRect(20, 10, 256, 256));
  resize(256, 256);
  const origin = () => layer.querySelector("[data-vision-cone]")?.getAttribute("points")?.split(" ")[0];
  expect(origin()).toBe("24.00,200.00");
  drag(surface, [32, 60], [32, 61]);
  expect(origin()).toBe("24.00,204.00");
  expect(screen.getByRole("slider", { name: "Aim Vision" })).toHaveAttribute("aria-valuenow", "180");
});

it("keeps a cropped Vision cone on its narrow strip of floor as the snapshot shrinks", () => {
  const resize = observeResize();
  const view = { project: (point: { x: number; y: number }) => point, unproject: (point: { x: number; y: number }) => point,
    rotation: 0 as const };
  const floor = { size: 512, alpha: new Uint8ClampedArray(512 * 512) };
  for (let i = 0; i < floor.size; i++) floor.alpha.fill(255, i * floor.size, i * floor.size + 18);
  vi.spyOn(mapFloor, "useMapFloor").mockReturnValue(floor);
  const marker: Drawing = { id: "watch", label: "Watch", kind: "Vision", size: "Medium", colour: "Teal",
    points: [{ x: 24, y: 32 }, { x: 24, y: 128 }] };
  const crop = { x: 0, y: 120, width: 900, height: 900 };
  const drawings = drawingsIn([marker], crop, view, 2, floor);
  expect(drawings).toEqual([marker]);
  const { container } = render(<svg viewBox="0 120 900 900">
    <StillDrawings drawings={drawings} view={view} mapName="Invented" />
  </svg>);
  resize(512, 512);
  const polygon = () => container.querySelector("[data-vision-cone]")?.getAttribute("points");
  const before = polygon();
  expect(before).toMatch(/^24.00,32.00 /);
  resize(256, 256);
  expect(polygon()).toEqual(before);
  expect(drawingsIn([marker], crop, view, 4, floor)).toEqual([marker]);
});

it("keeps a saved Vision bearing when resizing pushes its icon away from the edge", async () => {
  const resize = observeResize();
  const { choose, surface, bounds } = await openEditor();
  resize(400, 400);
  await choose("Vision");
  drag(surface, [32, 210]);
  await choose("Move");
  const handle = screen.getByRole("slider", { name: "Aim Vision" });
  expect(handle).toHaveAttribute("aria-valuenow", "0");
  bounds.mockReturnValue(new DOMRect(20, 10, 200, 200));
  resize(200, 200);
  expect(handle).toHaveAttribute("aria-valuenow", "0");
});

it("turns a Vision cone by dragging its handle with Move, and keeps the turn when the map is moved", async () => {
  const { choose, layer, surface, work } = await openEditor();
  await choose("Vision");
  drag(surface, [220, 210]);
  expect(layer.querySelector("[data-vision-handle]")).toBeNull();
  await choose("Move");
  const placed = visionOn(layer);
  expect(placed.handle![1]).toBeLessThan(placed.y);
  // Drag the handle round to the right of the icon.
  drag(surface, onScreen(placed.handle!), onScreen([placed.x + 100, placed.y]), onScreen([placed.x + 60, placed.y - 60]));
  const turned = visionOn(layer);
  expect(turned.looks).toBeCloseTo(90, 0);
  expect(turned.x).toBeCloseTo(placed.x);
  expect(turned.handle![0]).toBeGreaterThan(turned.x);
  await waitFor(() => {
    const [from, to] = (lastSave(work)?.content as { points: { x: number; y: number }[] }[])[0].points;
    expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeGreaterThan(0);
  });
  // Dragging the icon moves the cone and keeps the way it looks.
  drag(surface, onScreen([turned.x, turned.y]), onScreen([turned.x - 50, turned.y + 40]));
  const moved = visionOn(layer);
  expect(moved.x).toBeCloseTo(turned.x - 50);
  expect(moved.looks).toBeCloseTo(90, 0);
});

it("turns and removes a Vision cone from the keyboard", async () => {
  const { choose, layer, surface, user } = await openEditor();
  await choose("Vision");
  drag(surface, [220, 210]);
  await choose("Move");
  const handle = screen.getByRole("slider", { name: "Aim Vision" });
  expect(handle).toHaveAttribute("aria-valuenow", "0");
  handle.focus();
  await user.keyboard("{ArrowRight}{ArrowRight}");
  expect(screen.getByRole("slider", { name: "Aim Vision" })).toHaveAttribute("aria-valuenow", "30");
  await user.keyboard("{Shift>}{ArrowLeft}{/Shift}");
  expect(screen.getByRole("slider", { name: "Aim Vision" })).toHaveAttribute("aria-valuenow", "345");
  expect(visionOn(layer).looks).toBeCloseTo(345, 0);
  // Undo takes back one turn at a time.
  await user.keyboard("{Control>}z{/Control}");
  expect(screen.getByRole("slider", { name: "Aim Vision" })).toHaveAttribute("aria-valuenow", "30");
  screen.getByRole("slider", { name: "Aim Vision" }).focus();
  await user.keyboard("{Delete}");
  expect(layer.querySelector('[data-drawing="Vision"]')).toBeNull();
  expect(surface).toHaveFocus();
});

it("keeps another tab's drawing on save and can still undo this tab's drawing", async () => {
  const store = drawingStore();
  const work = vi.fn<DrawingRequest>(options => store(options));
  const { choose, layer, surface, user } = await openEditor(work);
  const savedKinds = () => (lastSave(work)?.content as { kind: string }[] | undefined)?.map(drawing => drawing.kind);
  // Another tab's save lands after this tab loaded or reloaded, and this tab is not refocused.
  const elsewhere = { schema_version: 1, updated_at: "2030-01-01T12:00:00Z",
    content: [{ kind: "Line", colour: "Teal", size: "Medium", points: [{ x: 100, y: 200 }, { x: 150, y: 200 }] }] };
  store({ method: "PUT", body: JSON.stringify(elsewhere) });

  await choose("Arrow");
  drag(surface, [100, 100], [150, 150]);
  await waitFor(() => expect(savedKinds()).toEqual(["Arrow", "Line"]));
  await waitFor(() => expect(layer.querySelector('[data-drawing="Line"]')).toBeInTheDocument());
  expect(layer.querySelector('[data-drawing="Arrow"]')).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(savedKinds()).toEqual(["Line"]));
});

it("reads and merges again when another browser saves between the read and write", async () => {
  const store = drawingStore();
  let writeElsewhere = false;
  const work = vi.fn<DrawingRequest>(options => {
    const response = store(options);
    if (options?.method !== "PUT" && writeElsewhere) {
      writeElsewhere = false;
      store({ method: "PUT", body: JSON.stringify({ schema_version: 2, updated_at: "2030-01-01T12:00:00Z", content: [
        { id: "other-line", kind: "Line", colour: "Teal", size: "Medium", points: [{ x: 100, y: 200 }, { x: 150, y: 200 }] },
      ] }) });
    }
    return response;
  });
  const { choose, layer, surface } = await openEditor(work);
  await choose("Arrow");
  writeElsewhere = true;
  await act(async () => { drag(surface, [100, 100], [150, 150]); });

  expect(await store().json()).toMatchObject({ content: [{ kind: "Arrow" }, { id: "other-line", kind: "Line" }] });
  expect(layer.querySelector('[data-drawing="Line"]')).toBeInTheDocument();
  expect(work.mock.calls.map(([options]) => options?.method ?? "GET")).toEqual(["GET", "GET", "PUT", "GET", "PUT"]);
  expect(new Headers(work.mock.calls[2][0]?.headers).get("If-None-Match")).toBe("*");
  expect(new Headers(work.mock.calls[4][0]?.headers).get("If-Match")).toBe('"1"');
});

it("keeps the drawing on screen and offers a retry when the saved version keeps changing", async () => {
  const store = drawingStore();
  let changing = true;
  const work = vi.fn<DrawingRequest>(options => (
    changing && options?.method === "PUT"
      ? Response.json({ detail: "The saved drawings changed before this save." }, { status: 412 })
      : store(options)
  ));
  const { choose, layer, surface, user } = await openEditor(work);
  await choose("Arrow");
  drag(surface, [100, 100], [150, 150]);

  expect(await screen.findByRole("alert")).toHaveTextContent("The saved drawings for this game kept changing in another browser, so they were not replaced.");
  expect(layer.querySelector('[data-drawing="Arrow"]')).toBeInTheDocument();
  expect(work.mock.calls.map(([options]) => options?.method ?? "GET"))
    .toEqual(["GET", "GET", "PUT", "GET", "PUT", "GET", "PUT"]);

  changing = false;
  await user.click(screen.getByRole("button", { name: "Try saving again" }));
  await waitFor(() => expect(lastSave(store)?.content).toHaveLength(1));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("does not erase again a Star that another browser erased and then brought back before this save", async () => {
  const store = drawingStore();
  let beforeNextSave: (() => void) | undefined;
  const work = vi.fn<DrawingRequest>(options => {
    if (options?.method === "PUT" && beforeNextSave) {
      beforeNextSave();
      beforeNextSave = undefined;
    }
    return store(options);
  });
  const { choose, layer, surface } = await openEditor(work);
  await choose("Star");
  drag(surface, [120, 210]);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));
  const placed = lastSave(work)!;
  // Another browser erases the Star, then brings it back with Undo just before this tab's erase is saved.
  store({ method: "PUT", body: JSON.stringify({ ...placed, content: [] }) });
  beforeNextSave = () => store({ method: "PUT", body: JSON.stringify(placed) });
  await choose("Erase");
  drag(surface, [120, 210]);

  // The service refuses the first save. The retry finds the Star back and leaves it, as the Undo came last.
  await waitFor(() => expect(work.mock.calls.filter(([options]) => options?.method === "PUT")).toHaveLength(3));
  expect(lastSave(work)?.content).toEqual(placed.content);
  expect(await store().json()).toMatchObject({ content: placed.content });
  await waitFor(() => expect(layer.querySelector('[data-drawing="Star"]')).toBeInTheDocument());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("does not erase again on a retry a Star that another browser erased and brought back while this save failed", async () => {
  const store = drawingStore();
  let refuse = false;
  const work = vi.fn<DrawingRequest>(options => {
    if (options?.method === "PUT" && refuse) {
      refuse = false;
      return Response.json({ detail: "Storage unavailable." }, { status: 503 });
    }
    return store(options);
  });
  const { choose, layer, surface, user } = await openEditor(work);
  await choose("Star");
  drag(surface, [120, 210]);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));
  const placed = lastSave(work)!;
  // Another browser erases the Star. This tab erases it too and reads that it is gone, but the save fails.
  store({ method: "PUT", body: JSON.stringify({ ...placed, content: [] }) });
  refuse = true;
  await choose("Erase");
  drag(surface, [120, 210]);
  expect(await screen.findByRole("alert")).toHaveTextContent("Drawings not saved. Storage unavailable.");

  // The other browser brings the Star back with Undo before the coach tries saving again here.
  store({ method: "PUT", body: JSON.stringify(placed) });
  await user.click(screen.getByRole("button", { name: "Try saving again" }));
  await waitFor(() => expect(work.mock.calls.filter(([options]) => options?.method === "PUT")).toHaveLength(3));
  expect(lastSave(work)?.content).toEqual(placed.content);
  expect(await store().json()).toMatchObject({ content: placed.content });
  await waitFor(() => expect(layer.querySelector('[data-drawing="Star"]')).toBeInTheDocument());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("rebases Undo and Redo when focus reloads another tab's drawing", async () => {
  const store = drawingStore();
  const work = vi.fn<DrawingRequest>(options => store(options));
  const { choose, layer, surface, user } = await openEditor(work);
  const savedKinds = () => (lastSave(work)?.content as { kind: string }[] | undefined)?.map(drawing => drawing.kind);
  await choose("Arrow");
  drag(surface, [100, 100], [150, 150]);
  await waitFor(() => expect(savedKinds()).toEqual(["Arrow"]));
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(savedKinds()).toEqual([]));
  // Another tab adds a drawing while this tab has a Redo step.
  const elsewhere = { ...lastSave(work), content: [
    { id: "other-pen", kind: "Pen", colour: "Teal", size: "Medium", points: [{ x: 100, y: 200 }] },
  ] };
  store({ method: "PUT", body: JSON.stringify(elsewhere) });

  act(() => { window.dispatchEvent(new Event("focus")); });
  await waitFor(() => expect(layer.querySelector('[data-drawing="Pen"]')).toBeInTheDocument());
  await redo({ user });
  await waitFor(() => expect(savedKinds()).toEqual(["Arrow", "Pen"]));
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(savedKinds()).toEqual(["Pen"]));
  expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
});

it("does not bring back a moved Star erased in another tab when undoing or redoing", async () => {
  const store = drawingStore();
  const work = vi.fn<DrawingRequest>(options => store(options));
  const { choose, layer, surface, user } = await openEditor(work);
  await choose("Star");
  drag(surface, [120, 210]);
  await choose("Move");
  drag(surface, [120, 210], [160, 210]);
  drag(surface, [160, 210], [200, 210]);
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(layer.querySelector('[data-drawing="Star"]')).toBeInTheDocument();

  store({ method: "PUT", body: JSON.stringify({ ...lastSave(work), content: [] }) });
  act(() => { window.dispatchEvent(new Event("focus")); });
  await waitFor(() => expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument());

  for (const action of ["Undo", "Redo", "Redo"]) {
    if (action === "Undo") await user.click(screen.getByRole("button", { name: action }));
    else await redo({ user });
    expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument();
    await waitFor(() => expect(lastSave(work)?.content).toEqual([]));
  }
});

it("keeps a Star erased in another tab erased when Undo runs before this tab reloads", async () => {
  const store = drawingStore();
  const work = vi.fn<DrawingRequest>(options => store(options));
  const { choose, layer, surface, user } = await openEditor(work);
  await choose("Star");
  drag(surface, [120, 210]);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));
  const placed = lastSave(work)!.content;
  await choose("Move");
  drag(surface, [120, 210], [160, 210]);
  await waitFor(() => expect(lastSave(work)?.content).not.toEqual(placed));

  // Another tab erases the Star, and this tab undoes its move before it reloads.
  store({ method: "PUT", body: JSON.stringify({ ...lastSave(work), content: [] }) });
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(lastSave(work)?.content).toEqual([]));
  await waitFor(() => expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument());

  await redo({ user });
  expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument();
});

it("lets Undo bring back a Star this tab erased, even after another tab erased the same Star again", async () => {
  const store = drawingStore();
  const work = vi.fn<DrawingRequest>(options => store(options));
  const { choose, layer, surface, user } = await openEditor(work);
  await choose("Star");
  drag(surface, [120, 210]);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));
  const placed = lastSave(work)!.content;
  await choose("Erase");
  drag(surface, [120, 210]);
  await waitFor(() => expect(lastSave(work)?.content).toEqual([]));

  // Another tab that has not reloaded erases the same Star. It was already gone from the saved
  // drawings, so that removes nothing, and this tab can still undo its own erase.
  store({ method: "PUT", body: JSON.stringify({ ...lastSave(work), content: [] }) });
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(lastSave(work)?.content).toEqual(placed));
  expect(layer.querySelector('[data-drawing="Star"]')).toBeInTheDocument();
});

it("does not let Undo bring back a Star another tab erased first, when this tab erased it too", async () => {
  const store = drawingStore();
  const work = vi.fn<DrawingRequest>(options => store(options));
  const { choose, layer, surface, user } = await openEditor(work);
  await choose("Star");
  drag(surface, [120, 210]);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));

  // Another tab erases the Star first, so this tab's own erase removes nothing from the saved drawings.
  store({ method: "PUT", body: JSON.stringify({ ...lastSave(work), content: [] }) });
  await choose("Erase");
  drag(surface, [120, 210]);
  await waitFor(() => expect(lastSave(work)?.content).toEqual([]));
  const saves = work.mock.calls.filter(([options]) => options?.method === "PUT").length;

  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(work.mock.calls.filter(([options]) => options?.method === "PUT").length).toBeGreaterThan(saves));
  expect(lastSave(work)?.content).toEqual([]);
  expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument();
});

const noAnswer = (): Response => {
  throw new TypeError("Failed to fetch");
};

// The service saves the drawings, but the answer to the next save never reaches the browser: the browser
// gets `lostAnswer` instead. With `stopped`, the read that follows fails too, as if the service stopped
// right after saving.
function losingAnswers(store = drawingStore(), lostAnswer = noAnswer) {
  let lose = false;
  let stopAfter = false;
  let failRead = false;
  const work = vi.fn<DrawingRequest>(async options => {
    if (failRead && options?.method !== "PUT") {
      failRead = false;
      throw new TypeError("Failed to fetch");
    }
    const response = await store(options);
    if (!lose || options?.method !== "PUT") return response;
    lose = false;
    failRead = stopAfter;
    return lostAnswer();
  });
  return { work, loseNextAnswer: (stopped = false) => { lose = true; stopAfter = stopped; } };
}

it.each([
  { kind: "no answer", lostAnswer: noAnswer },
  // The development server's proxy answers this way when it loses the connection to the service.
  { kind: "a proxy error answer", lostAnswer: () => new Response(null, { status: 502 }) },
  { kind: "a plain-text server error", lostAnswer: () => new Response("Internal Server Error", { status: 500 }) },
])("counts a save as saved after $kind when the saved drawings show it, so Undo removes the Star", async ({ lostAnswer }) => {
  const { work, loseNextAnswer } = losingAnswers(undefined, lostAnswer);
  const { choose, layer, surface, user } = await openEditor(work);
  loseNextAnswer();
  await choose("Star");
  drag(surface, [120, 210]);
  // The read after the lost answer finds the Star, so the save needs no retry and shows no error.
  await waitFor(() => expect(work.mock.calls.map(([options]) => options?.method ?? "GET")).toEqual(["GET", "GET", "PUT", "GET"]));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(lastSave(work)?.content).toEqual([]));
  expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument();
});

it("counts a save as saved when its drawings come back under another browser's change, and keeps that browser's erase", async () => {
  const store = drawingStore();
  const line = { kind: "Line", colour: "Teal", size: "Medium" };
  const other = { ...line, id: "other-line", points: [{ x: 100, y: 200 }, { x: 150, y: 200 }] };
  const later = { ...line, id: "later-line", points: [{ x: 100, y: 300 }, { x: 150, y: 300 }] };
  const put = (content: unknown[]) => store({ method: "PUT", body: JSON.stringify({
    schema_version: 2, updated_at: "2030-01-01T12:00:00Z", content,
  }) });
  const { work, loseNextAnswer } = losingAnswers(store, () => {
    // Another browser draws a second line right after this tab's save is written, and the answer is lost.
    put([...lastSave(work)!.content as unknown[], later]);
    throw new TypeError("Failed to fetch");
  });
  const { choose, layer, surface } = await openEditor(work);
  put([other]);
  loseNextAnswer();
  await choose("Star");
  drag(surface, [120, 210]);

  // The read after the lost answer finds the Star under the second line, so the save worked.
  await waitFor(() => expect(layer.querySelectorAll('[data-drawing="Line"]')).toHaveLength(2));
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(layer.querySelector('[data-drawing="Star"]')).toBeInTheDocument();

  // The other browser erases the Star. The next save here keeps it erased.
  put([other, later]);
  await choose("Arrow");
  drag(surface, [300, 300], [340, 340]);
  const kinds = () => (lastSave(work)?.content as { kind: string }[]).map(drawing => drawing.kind);
  await waitFor(() => expect(kinds()).toEqual(["Line", "Line", "Arrow"]));
  expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("removes with Undo a Star whose save went unanswered as the service stopped, even after another tab moved it", async () => {
  const store = drawingStore();
  const { work, loseNextAnswer } = losingAnswers(store);
  const { choose, layer, surface, user } = await openEditor(work);
  loseNextAnswer(true);
  await choose("Star");
  drag(surface, [120, 210]);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the local match service.");

  // Another tab moves the Star that this tab's unanswered save put there.
  const saved = lastSave(work)!;
  const [star] = JSON.parse(JSON.stringify(saved.content)) as { points: { x: number; y: number }[] }[];
  const moved = { ...star, points: [{ x: star.points[0].x + 10, y: star.points[0].y }] };
  store({ method: "PUT", body: JSON.stringify({ ...saved, content: [moved] }) });
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(lastSave(work)?.content).toEqual([]));
  expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("removes with Undo a Star whose save got a plain refusal from something in between as the service stopped", async () => {
  const store = drawingStore();
  // Only the service's own refusal shows that nothing was written. The service saved this Star.
  const { work, loseNextAnswer } = losingAnswers(store, () => new Response("Precondition Failed", { status: 412 }));
  const { choose, layer, surface, user } = await openEditor(work);
  loseNextAnswer(true);
  await choose("Star");
  drag(surface, [120, 210]);
  expect(await screen.findByRole("alert")).toHaveTextContent("Drawings not saved.");

  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(lastSave(work)?.content).toEqual([]));
  expect(await store().json()).toMatchObject({ content: [] });
  expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("lets Undo bring back a Star whose erase went unanswered as the service stopped", async () => {
  const { work, loseNextAnswer } = losingAnswers();
  const { choose, layer, surface, user } = await openEditor(work);
  await choose("Star");
  drag(surface, [120, 210]);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));
  const placed = lastSave(work)!.content;
  loseNextAnswer(true);
  await choose("Erase");
  drag(surface, [120, 210]);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the local match service.");

  await user.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(lastSave(work)?.content).toEqual(placed));
  expect(layer.querySelector('[data-drawing="Star"]')).toBeInTheDocument();
});

it("erases a line beside a narrow label, using the label as the browser drew it", async () => {
  const resize = observeResize();
  const { choose, layer, surface, user } = await openEditor();
  resize(400, 400);
  await choose("Arrow");
  drag(surface, [275, 150], [275, 270]);
  await choose("Star");
  // The label is written in the Markers pop-up, which stays open while the coach types.
  await user.click(screen.getByRole("button", { name: "Marker" }));
  const label = within(screen.getByRole("dialog", { name: "Markers" })).getByRole("textbox", { name: "Marker label" });
  await user.clear(label);
  await user.type(label, "i".repeat(24));
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Markers" })).not.toBeInTheDocument();
  drag(surface, [120, 210]);
  // Narrow letters make a plate much shorter than the estimate, which would reach the line.
  const drawnPlate = () => vi.spyOn(layer.querySelector('[data-drawing="Star"] [data-drawing-label] span')!,
    "getBoundingClientRect").mockReturnValue(new DOMRect(139, 200, 94, 20));
  drawnPlate();

  await choose("Erase");
  drag(surface, [275, 210]);
  expect(layer.querySelector('[data-drawing="Arrow"]')).not.toBeInTheDocument();
  expect(layer.querySelector('[data-drawing="Star"]')).toBeInTheDocument();

  drawnPlate();
  drag(surface, [230, 210]);
  expect(layer.querySelector('[data-drawing="Star"]')).not.toBeInTheDocument();
});

it("uses shortcuts inside Replay and lets the coach type them as map text", async () => {
  const { choose, tools, surface, layer, user } = await openEditor();
  await choose("Move");
  const shortcuts = [
    ["p", "Pen"], ["a", "Arrow"], ["e", "Erase"], ["v", "Move"], ["t", "Text"],
  ] as const;
  surface.focus();
  for (const [key, name] of shortcuts) {
    await user.keyboard(key);
    expect(tools.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    expect(surface).toHaveFocus();
  }
  // Line, Rectangle and Circle are not tools any more, so their old keys change nothing.
  await user.keyboard("lrc");
  expect(tools.getByRole("button", { name: "Text" })).toHaveAttribute("aria-pressed", "true");
  drag(surface, [125, 100]);
  const input = screen.getByRole("textbox", { name: "Map text" });
  expect(input).toHaveFocus();
  await user.type(input, "place at C");
  expect(tools.getByRole("button", { name: "Text" })).toHaveAttribute("aria-pressed", "true");
  const undoInInput = new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true });
  fireEvent(input, undoInInput);
  expect(undoInInput.defaultPrevented).toBe(false);
  await user.keyboard("{Enter}");
  expect(within(layer).getByText("place at C")).toBeInTheDocument();
  expect(surface).toHaveFocus();
  await user.keyboard("{Control>}z{/Control}");
  expect(within(layer).queryByText("place at C")).not.toBeInTheDocument();
  await user.keyboard("{Control>}{Shift>}Z{/Shift}{/Control}");
  expect(within(layer).getByText("place at C")).toBeInTheDocument();
  await user.keyboard("{Meta>}z{/Meta}");
  expect(within(layer).queryByText("place at C")).not.toBeInTheDocument();
  await user.keyboard("{Meta>}y{/Meta}");
  expect(within(layer).getByText("place at C")).toBeInTheDocument();

  const time = screen.getByRole("slider", { name: "Time in round" });
  time.focus();
  await user.keyboard("p");
  expect(tools.getByRole("button", { name: "Pen" })).toHaveAttribute("aria-pressed", "true");
});

it("keeps a marker's label when the same marker is picked again, and gives another marker its own name", async () => {
  const { choose, surface, layer, user } = await openEditor();
  await user.click(screen.getByRole("button", { name: "Marker" }));
  const label = within(screen.getByRole("dialog", { name: "Markers" })).getByRole("textbox", { name: "Marker label" });
  await user.clear(label);
  await user.type(label, "Keep flank");
  await user.click(within(screen.getByRole("group", { name: "Markers" })).getByRole("button", { name: "Flag" }));
  drag(surface, [80, 150]);
  await user.click(screen.getByRole("button", { name: "Marker" }));
  expect(within(screen.getByRole("dialog", { name: "Markers" })).getByRole("textbox", { name: "Marker label" })).toHaveValue("Keep flank");
  await user.click(within(screen.getByRole("group", { name: "Markers" })).getByRole("button", { name: "Flag" }));
  drag(surface, [200, 150]);
  await choose("Star");
  drag(surface, [320, 150]);
  expect([...layer.querySelectorAll(".draw-map-label")].map(plate => plate.textContent)).toEqual(["Keep flank", "Keep flank", "Star"]);
});

it("drops all six marker types and leaves a readable label clear of its marker after a resize", async () => {
  const resize = observeResize();
  const { choose, surface, layer, user, work } = await openEditor();
  const markers = ["Spike", "Vision", "Danger", "Unsure", "Star", "Flag"];
  for (const [index, marker] of markers.entries()) {
    await choose(marker);
    if (index === 0) {
      await user.click(screen.getByRole("button", { name: "Marker" }));
      const label = within(screen.getByRole("dialog", { name: "Markers" })).getByRole("textbox", { name: "Marker label" });
      await user.clear(label);
      await user.type(label, "Plant here");
      await user.keyboard("{Escape}");
    }
    const x = 60 + 60 * index;
    drag(surface, [x, 150], marker === "Vision" ? [x + 10, 140] : [x, 150]);
    const mark = layer.querySelector(`[data-drawing="${marker}"]`)!;
    expect(mark).toHaveTextContent(index === 0 ? "Plant here" : marker);
    const icon = mark.querySelector("[data-marker-icon]")!;
    const text = mark.querySelector("[data-drawing-label]")!;
    const anchorX = (x - 20) * 1024 / 400;
    const labelX = Number(text.getAttribute("x"));
    const labelWidth = Number(text.getAttribute("width"));
    const iconX = Number(icon.getAttribute("transform")?.match(/^translate\(([^ ]+)/)?.[1]);
    expect(iconX).toBeCloseTo(anchorX);
    const gap = anchorX < 512 ? labelX - anchorX : anchorX - labelX - labelWidth;
    expect(gap).toBeCloseTo(19);
    expect(gap).toBeGreaterThan(Number(icon.querySelector("circle")?.getAttribute("r")));
  }
  resize(200, 250);
  const spike = layer.querySelector('[data-drawing="Spike"]')!;
  const icon = spike.querySelector("[data-marker-icon]")!;
  const label = spike.querySelector("[data-drawing-label]")!;
  const unit = 1024 / 200;
  expect(icon.getAttribute("transform")).toContain(`scale(${unit})`);
  expect(Number(label.getAttribute("x")) - 102.4).toBeCloseTo(19 * unit);
  expect(Number(label.getAttribute("x")) + Number(label.getAttribute("width")) * unit).toBeLessThanOrEqual(1024);
  expect(label.firstElementChild).toHaveStyle({ fontSize: "13px" });
  await waitFor(() => expect(lastSave(work)?.content).toMatchObject([
    { label: "Plant here" }, { kind: "Vision", points: [expect.any(Object), expect.any(Object)] },
    { kind: "Danger" }, { kind: "Unsure" }, { kind: "Star" }, { kind: "Flag" },
  ]));
});

it("holds the same world coordinates after resizing, seeking and changing round or tab", async () => {
  const { choose, surface, layer, bounds, user, work } = await openEditor();
  await choose("Arrow");
  drag(surface, [120, 110], [220, 210]);
  await waitFor(() => expect(lastSave(work)).toBeDefined());
  const saved = lastSave(work)?.content;
  const view = mapProjection(getMapByName("Ascent")!, "attacker");
  expect(saved).toMatchObject([{ points: [view.unproject({ x: 256, y: 256 }), view.unproject({ x: 512, y: 512 })] }]);
  const drawn = layer.querySelector('[data-drawing="Arrow"]')!.getAttribute("points");

  bounds.mockReturnValue(new DOMRect(35, 55, 200, 200));
  drag(surface, [85, 105], [135, 155]);
  const [first] = saved as { id: string }[];
  await waitFor(() => expect(lastSave(work)?.content).toEqual([first, { ...first, id: expect.any(String) }]));
  expect((lastSave(work)?.content as { id: string }[])[1].id).not.toBe(first.id);
  fireEvent.change(screen.getByRole("slider", { name: "Time in round" }), { target: { value: 15 } });
  expect(layer.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(2);
  // A drawing belongs to its round (D-068): round 13, Utility and Heatmap have none of round 12's.
  const arrows = () => screen.getByRole("group", { name: "Drawing area" }).parentElement!.querySelectorAll('[data-drawing="Arrow"]');
  await pickRound(user, "Round 13, North");
  expect(arrows()).toHaveLength(0);
  for (const name of ["Utility", "Heatmap"]) {
    await user.click(screen.getByRole("tab", { name }));
    expect(arrows()).toHaveLength(0);
  }
  await user.click(screen.getByRole("tab", { name: "Replay" }));
  await pickRound(user, "Round 12, North");
  const reopened = screen.getByRole("group", { name: "Drawing area" }).parentElement!;
  for (const line of reopened.querySelectorAll('[data-drawing="Arrow"]')) {
    expect(line).toHaveAttribute("points", drawn);
  }
  expect(reopened.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(2);
});

it("fits an 80-letter Thick note on the map after it shrinks to 200 pixels", async () => {
  const resize = observeResize();
  const { choose, layer, surface, user } = await openEditor();
  resize(400, 400);
  await choose("Text");
  await choose("Thick");
  drag(surface, [220, 210]);
  const note = "W".repeat(80);
  fireEvent.change(screen.getByRole("textbox", { name: "Map text" }), { target: { value: note } });
  await user.keyboard("{Enter}");
  resize(200, 200);

  const box = layer.querySelector('[data-drawing="Text"] [data-drawing-label]')!;
  expect(box).toHaveTextContent(note);
  const [x, y, width, height] = ["x", "y", "width", "height"].map(name => Number(box.getAttribute(name)));
  const unit = MAP_SIZE / 200;
  expect(x).toBeGreaterThanOrEqual(0);
  expect(y).toBeGreaterThanOrEqual(0);
  expect(x + width * unit).toBeLessThanOrEqual(MAP_SIZE);
  expect(y + height * unit).toBeLessThanOrEqual(MAP_SIZE);

  const fontSize = parseFloat((box.firstElementChild as HTMLElement).style.fontSize);
  const lettersPerLine = Math.floor((width - 8) / (fontSize * 1.1));
  const lines = Math.ceil(note.length / lettersPerLine);
  expect(lines * fontSize * 1.15 + 4).toBeLessThanOrEqual(height);
  expect(fontSize).toBeLessThan(18);
});

it("coalesces edits during a save and restores the finished document when the review reopens", async () => {
  const store = drawingStore();
  let complete: (() => void) | undefined;
  const work = vi.fn((options?: RequestInit) => {
    if (options?.method !== "PUT" || complete) return store(options);
    return new Promise<Response>(resolve => {
      complete = () => resolve(store(options));
    });
  });
  const { choose, surface, layer } = await openEditor(work);
  await choose("Pen");
  drag(surface, [120, 110]);
  await waitFor(() => expect(complete).toBeTypeOf("function"));
  drag(surface, [220, 210]);
  drag(surface, [320, 310]);
  expect(layer.querySelectorAll('[data-drawing="Pen"]')).toHaveLength(3);
  expect(work.mock.calls.filter(([options]) => options?.method === "PUT")).toHaveLength(1);

  cleanup();
  openReview(Response.json(detail), undefined, emptyTimeline, work);
  // The first load and the first save's look at the saved copy; the reopened game waits for the saves.
  expect(work.mock.calls.filter(([options]) => options?.method !== "PUT")).toHaveLength(2);
  complete?.();
  await waitFor(() => {
    const restored = screen.getByRole("group", { name: "Drawing area" }).parentElement!;
    expect(restored.querySelectorAll('[data-drawing="Pen"]')).toHaveLength(3);
  });
  expect(work.mock.calls.map(([options]) => options?.method ?? "GET"))
    .toEqual(["GET", "GET", "PUT", "GET", "PUT", "GET"]);
  expect(lastSave(store)).toMatchObject({ schema_version: 2, updated_at: expect.stringMatching(/Z$/) });
  expect(lastSave(store)?.content).toHaveLength(3);
});

it("keeps both requests for a save inside the same game lock", async () => {
  let held = false;
  const request = vi.fn(async (_name: string, save: () => Promise<void>) => {
    held = true;
    try {
      await save();
    } finally {
      held = false;
    }
  });
  vi.stubGlobal("navigator", { locks: { request } });
  const store = drawingStore();
  const requests: [string, boolean][] = [];
  const work = vi.fn((options?: RequestInit) => {
    requests.push([options?.method ?? "GET", held]);
    return store(options);
  });
  const { choose, surface } = await openEditor(work);
  await choose("Arrow");
  drag(surface, [100, 100], [150, 150]);
  await waitFor(() => expect(lastSave(work)?.content).toHaveLength(1));

  expect(request).toHaveBeenCalledExactlyOnceWith(`team-scouter-drawings:${inventedGame.id}`, expect.any(Function));
  expect(requests).toEqual([["GET", false], ["GET", true], ["PUT", true]]);
});

it("asks before the page closes while a drawing is still waiting to be saved", async () => {
  const store = drawingStore();
  let complete: (() => void) | undefined;
  const work = vi.fn((options?: RequestInit) => {
    if (options?.method !== "PUT" || complete) return store(options);
    return new Promise<Response>(resolve => {
      complete = () => resolve(store(options));
    });
  });
  const leave = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const { choose, surface } = await openEditor(work);
  expect(leave()).toBe(false);
  await choose("Pen");
  drag(surface, [120, 110]);
  await waitFor(() => expect(complete).toBeTypeOf("function"));
  drag(surface, [220, 210]);
  expect(leave()).toBe(true);

  complete?.();
  await waitFor(() => expect(lastSave(store)?.content).toHaveLength(2));
  await waitFor(() => expect(leave()).toBe(false));
});

it.each([
  { kind: "the service can't read them", failure: () => Response.json({ detail: "Storage unavailable." }, { status: 503 }),
    message: "Drawings didn't load. Storage unavailable." },
  // A 404 without the service's own answer does not show that nothing is saved.
  { kind: "a plain 404 answers instead of the service", failure: () => new Response("Not Found", { status: 404 }),
    message: "Drawings didn't load. The local match service could not answer. Check that it is running, then try again." },
  // Nor does the service's answer for a path it doesn't know, such as from an older service.
  { kind: "the service does not know the path", failure: () => Response.json({ detail: "Not Found" }, { status: 404 }),
    message: "Drawings didn't load. Not Found" },
])("blocks writes after a failed load when $kind and restores saved work after a retry", async ({ failure, message }) => {
  const stored = { schema_version: 1, updated_at: "2030-01-01T12:00:00Z",
    content: [{ kind: "Pen", colour: "White", size: "Medium", points: [{ x: 100, y: 200 }] }] };
  const work = vi.fn<(options?: RequestInit) => Response>()
    .mockImplementationOnce(failure)
    .mockImplementation(() => Response.json(stored, { headers: { ETag: '"1"' } }));
  const user = openReview(Response.json(detail), undefined, emptyTimeline, work);
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  const surface = screen.getByRole("group", { name: "Drawing area" });
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
  expect(screen.getByRole("button", { name: "Pen" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Clear drawings" })).toBeDisabled();
  drag(surface, [20, 20], [50, 50]);
  expect(work.mock.calls.map(([options]) => options?.method ?? "GET")).toEqual(["GET"]);

  await user.click(screen.getByRole("button", { name: "Try loading again" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Pen" })).toBeEnabled());
  expect(surface.parentElement?.querySelector('[data-drawing="Pen"]')).toBeInTheDocument();
  expect(work.mock.calls.map(([options]) => options?.method ?? "GET")).toEqual(["GET", "GET"]);
});

it("keeps the edit on screen and skips the write when the saved copy cannot be read", async () => {
  const store = drawingStore();
  let unreadable = false;
  const work = vi.fn((options?: RequestInit) => {
    if (unreadable && options?.method !== "PUT") {
      return Response.json({ detail: "Storage unavailable." }, { status: 503 });
    }
    return store(options);
  });
  const { choose, layer, surface, user } = await openEditor(work);
  unreadable = true;
  await choose("Pen");
  await act(async () => { drag(surface, [120, 110]); });

  expect.soft(work.mock.calls.map(([options]) => options?.method ?? "GET")).toEqual(["GET", "GET"]);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The saved drawings for this game could not be read, so they were not replaced. Your latest changes are not saved yet.",
  );
  expect(layer.querySelector('[data-drawing="Pen"]')).toBeInTheDocument();

  unreadable = false;
  await user.click(screen.getByRole("button", { name: "Try saving again" }));
  await waitFor(() => expect(lastSave(store)?.content).toHaveLength(1));
});

it("says the service can't be reached when the read before a save fails for that reason", async () => {
  const store = drawingStore();
  let offline = false;
  const work = vi.fn((options?: RequestInit) => (
    offline ? Promise.reject(new TypeError("Failed to fetch")) : store(options)
  ));
  const { choose, surface, user } = await openEditor(work);
  offline = true;
  await choose("Pen");
  await act(async () => { drag(surface, [120, 110]); });

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the local match service.");
  expect(work.mock.calls.map(([options]) => options?.method ?? "GET")).toEqual(["GET", "GET"]);

  offline = false;
  await user.click(screen.getByRole("button", { name: "Try saving again" }));
  await waitFor(() => expect(lastSave(store)?.content).toHaveLength(1));
});

it("keeps a stroke drawn while another tab's drawing arrives", async () => {
  const store = drawingStore();
  let release: (() => void) | undefined;
  let reads = 0;
  const work = vi.fn<DrawingRequest>(options => {
    if (options?.method === "PUT" || ++reads !== 2) return store(options);
    // Hold the read for this tab's first save until the next stroke is under way.
    return new Promise<Response>(resolve => { release = () => resolve(store(options)); });
  });
  const { choose, layer, surface } = await openEditor(work);
  const savedKinds = () => (lastSave(work)?.content as { kind: string }[] | undefined)?.map(drawing => drawing.kind);
  // Another tab saved a line after this tab loaded.
  store({ method: "PUT", body: JSON.stringify({ schema_version: 2, updated_at: "2030-01-01T12:00:00Z", content: [
    { id: "other-line", kind: "Line", colour: "Teal", size: "Medium", points: [{ x: 100, y: 200 }, { x: 150, y: 200 }] },
  ] }) });

  await choose("Arrow");
  drag(surface, [100, 100], [150, 150]);
  await waitFor(() => expect(release).toBeDefined());
  await choose("Pen");
  const pointer = ([clientX, clientY]: [number, number]) => ({ pointerId: 1, button: 0, clientX, clientY });
  fireEvent.pointerDown(surface, pointer([200, 300]));
  fireEvent.pointerMove(surface, pointer([260, 320]));
  // The held read lands mid-stroke and brings in the other tab's line.
  await act(async () => { release?.(); });
  await waitFor(() => expect(layer.querySelector('[data-drawing="Line"]')).toBeInTheDocument());
  expect(layer.querySelector('[data-drawing="Pen"]')).toBeInTheDocument();

  fireEvent.pointerUp(surface, pointer([300, 330]));
  await waitFor(() => expect(savedKinds()).toEqual(["Arrow", "Pen", "Line"]));
});

it("shows a failed save and retries the latest drawing document", async () => {
  const store = drawingStore();
  let failed = false;
  const work = vi.fn((options?: RequestInit) => {
    if (options?.method === "PUT" && !failed) {
      failed = true;
      return Response.json({ detail: "Storage unavailable." }, { status: 503 });
    }
    return store(options);
  });
  const { choose, surface, user } = await openEditor(work);
  await choose("Pen");
  drag(surface, [120, 110]);
  expect(await screen.findByRole("alert")).toHaveTextContent("Drawings not saved. Storage unavailable.");
  await user.click(screen.getByRole("button", { name: "Try saving again" }));
  await waitFor(() => expect(work.mock.calls.filter(([options]) => options?.method === "PUT")).toHaveLength(2));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(lastSave(store)?.content).toHaveLength(1);
});

it("keeps a drawing whose save fails after Replay closes and saves it from the reopened game", async () => {
  const store = drawingStore();
  let fail: (() => void) | undefined;
  const work = vi.fn((options?: RequestInit) => {
    if (options?.method !== "PUT" || fail) return store(options);
    return new Promise<Response>(resolve => {
      fail = () => resolve(Response.json({ detail: "Storage unavailable." }, { status: 503 }));
    });
  });
  const leave = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const { choose, surface } = await openEditor(work);
  await choose("Pen");
  drag(surface, [120, 110]);
  await waitFor(() => expect(fail).toBeTypeOf("function"));

  cleanup();
  fail?.();
  const user = openReview(Response.json(detail), undefined, emptyTimeline, work);
  expect(await screen.findByRole("alert")).toHaveTextContent("Drawings not saved. Storage unavailable.");
  expect(leave()).toBe(true);
  const layer = screen.getByRole("group", { name: "Drawing area" }).parentElement!;
  await waitFor(() => expect(layer.querySelectorAll('[data-drawing="Pen"]')).toHaveLength(1));
  await user.click(screen.getByRole("button", { name: "Try saving again" }));
  await waitFor(() => expect(lastSave(store)?.content).toHaveLength(1));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  expect(leave()).toBe(false);
  // Each save looks at the saved copy first; the reopened game shows the unsaved drawing without a load.
  expect(work.mock.calls.map(([options]) => options?.method ?? "GET")).toEqual(["GET", "GET", "PUT", "GET", "PUT"]);
});

it("keeps hosted drawings in the open tab through the existing tab store", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const { choose, surface, work } = await openEditor();
  await choose("Pen");
  drag(surface, [120, 110]);
  cleanup();
  openReview(Response.json(detail), undefined, emptyTimeline, work);
  await waitFor(() => expect(screen.getByRole("group", { name: "Drawing area" })
    .parentElement?.querySelector('[data-drawing="Pen"]')).toBeInTheDocument());
  expect(work).not.toHaveBeenCalled();
});

it("keeps an unrecognized drawing document protected from edits", async () => {
  const work = vi.fn(() => Response.json({ schema_version: 3, content: [] }, { headers: { ETag: '"1"' } }));
  openReview(Response.json(detail), undefined, emptyTimeline, work);
  expect(await screen.findByRole("alert")).toHaveTextContent("The saved drawings for this game could not be read.");
  expect(screen.getByRole("button", { name: "Pen" })).toBeDisabled();
  expect(work).toHaveBeenCalledTimes(1);
});

it("opens the round list and changes round without scrolling the page", async () => {
  const scrollIntoView = vi.fn();
  const scrollPage = vi.fn();
  vi.stubGlobal("scrollTo", scrollPage);
  Element.prototype.scrollIntoView = scrollIntoView;
  try {
    const user = openReview(Response.json(detail));
    await waitFor(() => expectRound(12));
    const rounds = await openRounds(user);
    expect(rounds.getByRole("radio", { name: "Round 12, North" })).toBeChecked();
    // The keys move through the rounds inside the pop-up, which stays open.
    rounds.getByRole("radio", { name: "Round 12, North" }).focus();
    await user.keyboard("{ArrowRight}");
    expectRound(13);
    expect(screen.getByRole("dialog", { name: "Rounds" })).toBeInTheDocument();
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollPage).not.toHaveBeenCalled();
  } finally {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    vi.restoreAllMocks();
  }
});

it("closes the round list on a click but keeps it open on a tap, so the round's buy card shows", async () => {
  const user = openReview(Response.json(detail));
  await waitFor(() => expectRound(12));
  let rounds = await openRounds(user);
  await user.pointer({ keys: "[TouchA]", target: rounds.getByRole("radio", { name: "Round 13, North" }) });
  await waitFor(() => expectRound(13));
  expect(screen.getByRole("dialog", { name: "Rounds" })).toBeInTheDocument();
  rounds = within(screen.getByRole("dialog", { name: "Rounds" }));
  await user.click(rounds.getByRole("radio", { name: /^Round 12,/ }));
  expectRound(12);
  expect(screen.queryByRole("dialog", { name: "Rounds" })).not.toBeInTheDocument();
});

const askName = "Ask little homie";
// What a question from an earlier visit shows in its answer's place, with its button.
const notKept = "Answer not keptAsk again";
const suggestions = [
  "How do we get onto B against their setup?",
  "How do they hold A on defense?",
  "What do they do on eco rounds?",
];

// Saved before the questions asked in a test, so those come after them.
function askDocument(...questions: string[]) {
  const time = "2000-01-01T12:00:00Z";
  return { schema_version: 1, updated_at: time, content: questions.map(text => ({ text, asked_at: time })) };
}

type AskService = {
  saved?: unknown;
  load?: () => Response;
  save?: (document: WorkDocument) => Response | Promise<Response>;
  strict?: boolean;
};

// The invented service keeps what was saved, so each save's read finds the save before it. A test sets
// `service.saved` to play another tab that saves the same game.
function openAskReview({ saved, load, save = () => new Response(null, { status: 204 }), strict = false }: AskService = {}) {
  const service = { saved };
  const get = vi.fn(load ?? (() => service.saved === undefined ? noDrawings() : Response.json(service.saved)));
  const put = vi.fn(async (document: WorkDocument) => {
    const response = await save(document);
    if (response.ok) service.saved = document;
    return response;
  });
  const user = openReview(Response.json(detail), undefined, undefined, undefined, strict, options =>
    options?.method === "PUT" ? put(JSON.parse(String(options.body)) as WorkDocument) : get());
  return { user, get, put, service };
}

const savedQuestion = (text: string, asked_at: string) => ({ text, asked_at });

async function openAsk(user: ReturnType<typeof userEvent.setup>) {
  const opener = await screen.findByRole("button", { name: askName });
  await user.click(opener);
  const panel = screen.getByRole("complementary", { name: askName });
  const field = within(panel).getByRole("textbox", { name: "Ask a question" });
  return { opener, panel, field };
}

function suggestedQuestions(panel: HTMLElement) {
  return within(panel).queryAllByRole("button").filter(button => suggestions.includes(button.textContent ?? ""));
}

it("opens and closes Ask with both buttons, moves focus, and loads the empty conversation once", async () => {
  const { user, get, put } = openAskReview({ strict: true });
  const opener = await screen.findByRole("button", { name: askName });
  const roster = screen.getByRole("complementary", { name: "Round details" });
  expect(opener).toHaveAttribute("aria-expanded", "false");
  // The round's details step aside, out of reach, while Ask is open.
  const viewPanel = roster.closest(".review-view-panel")!;
  expect(viewPanel).not.toHaveAttribute("inert");
  expect(screen.queryByRole("complementary", { name: askName })).not.toBeInTheDocument();

  const { panel, field } = await openAsk(user);
  expect(opener).toHaveAttribute("aria-expanded", "true");
  expect(opener).toHaveAttribute("aria-controls", panel.id);
  expect(field).toHaveFocus();
  expect(field).toHaveAttribute("placeholder", "Ask about this game");
  expect(field).toHaveAttribute("maxlength", "500");
  expect(viewPanel).toHaveAttribute("inert");
  expect(within(panel).getByText("About: This game")).toBeVisible();
  expect(within(panel).getByRole("heading", { name: "Little homie" }))
    .toHaveAttribute("title", "Answers come from counting the rounds of this game. It suggests options; you decide.");
  expect(within(panel).queryByRole("button", { name: "New question" })).not.toBeInTheDocument();
  expect(await within(panel).findByRole("heading", { name: "Suggested" })).toBeVisible();
  expect(suggestedQuestions(panel).map(button => button.textContent)).toEqual(suggestions);

  // Little homie by the map closes it again, and so does its tab.
  await user.click(opener);
  expect(opener).toHaveFocus();
  expect(opener).toHaveAttribute("aria-expanded", "false");
  expect(viewPanel).not.toHaveAttribute("inert");
  expect(panel).not.toBeVisible();
  await user.click(opener);
  expect(field).toHaveFocus();
  await user.click(opener);
  expect(opener).toHaveFocus();
  expect(opener).toHaveAttribute("aria-expanded", "false");
  expect(panel).not.toBeVisible();
  expect(get).toHaveBeenCalledTimes(1);
  expect(put).not.toHaveBeenCalled();
});

it("asks by suggestion, Enter and the send button, skips blank input and offers only new suggestions", async () => {
  const { user, put, service } = openAskReview();
  const { panel, field } = await openAsk(user);
  const ask = within(panel).getByRole("button", { name: "Ask" });
  await waitFor(() => expect(ask).toBeEnabled());
  await user.type(field, "   {Enter}");
  await user.click(ask);
  expect(put).not.toHaveBeenCalled();
  expect(within(panel).queryByText(noAnswerMessage)).not.toBeInTheDocument();

  await user.click(within(panel).getByRole("button", { name: suggestions[0] }));
  expect(field).toHaveFocus();
  expect(field).toHaveValue("");
  expect(within(panel).getByRole("heading", { name: "Ask next" })).toBeVisible();
  expect(suggestedQuestions(panel).map(button => button.textContent)).toEqual(suggestions.slice(1));

  await waitFor(() => expect(ask).toBeEnabled());
  await user.type(field, `  ${suggestions[1]}  {Enter}`);
  expect(field).toHaveFocus();
  expect(field).toHaveValue("");
  await user.type(field, suggestions[2]);
  await waitFor(() => expect(ask).toBeEnabled());
  await user.click(ask);
  expect(field).toHaveFocus();
  expect(field).toHaveValue("");
  expect(within(panel).queryByRole("heading", { name: "Ask next" })).not.toBeInTheDocument();
  const conversation = within(within(panel).getByRole("log"));
  await waitFor(() => expect(conversation.getAllByText(noAnswerMessage)).toHaveLength(3));
  suggestions.forEach(text => expect(conversation.getByText(text)).toBeVisible());

  await waitFor(() => expect(service.saved).toEqual({
    schema_version: 1, updated_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
    content: suggestions.map(text => ({ text, asked_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/) })),
  }));
});

it("loads saved questions in order and New question saves an empty conversation", async () => {
  const { user, put } = openAskReview({ saved: askDocument("First saved question?", suggestions[0]) });
  const { panel, field } = await openAsk(user);
  const conversation = await within(panel).findByRole("log");
  expect(await within(conversation).findByText("First saved question?")).toBeVisible();
  expect(conversation.textContent).toBe(`First saved question?${notKept}${suggestions[0]}${notKept}`);
  expect(suggestedQuestions(panel).map(button => button.textContent)).toEqual(suggestions.slice(1));

  await user.type(field, "An unfinished question");
  await user.click(within(panel).getByRole("button", { name: "New question" }));
  expect(field).toHaveFocus();
  expect(field).toHaveValue("");
  expect(conversation).toBeEmptyDOMElement();
  expect(within(panel).getByRole("heading", { name: "Suggested" })).toBeVisible();
  await waitFor(() => expect(put).toHaveBeenCalledWith(expect.objectContaining({ content: [] })));
});

it.each([
  { ...askDocument("Saved question?"), schema_version: 2 },
  { ...askDocument(), content: [{ text: "Saved question?", asked_at: "not a date" }] },
])("protects an unreadable conversation until the coach chooses New question %#", async (document) => {
  const { user, put } = openAskReview({ saved: document });
  const { panel, field } = await openAsk(user);
  expect(await within(panel).findByRole("alert")).toHaveTextContent("Earlier questions unreadable");
  expect(within(panel).queryByRole("heading", { name: "Suggested" })).not.toBeInTheDocument();
  expect(field).toHaveAttribute("readonly");
  expect(within(panel).getByRole("button", { name: "Ask" })).toBeDisabled();
  await user.type(field, "Do not overwrite{Enter}");
  expect(put).not.toHaveBeenCalled();

  await user.click(within(panel).getByRole("button", { name: "New question" }));
  expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
  expect(within(panel).getByRole("heading", { name: "Suggested" })).toBeVisible();
  expect(field).not.toHaveAttribute("readonly");
  await waitFor(() => expect(put).toHaveBeenCalledWith(expect.objectContaining({ content: [] })));
});

it("shows a failed load, then retries before letting the coach ask", async () => {
  const load = vi.fn(() => Response.json(askDocument("Recovered question?")));
  load.mockImplementationOnce(() => Response.json({ detail: "Cannot load the saved work." }, { status: 404 }));
  const { user, put } = openAskReview({ load });
  const { panel, field } = await openAsk(user);
  expect(await within(panel).findByRole("alert")).toHaveTextContent(
    "Earlier questions didn't load. Cannot load the saved work.",
  );
  expect(within(panel).queryByRole("heading", { name: "Suggested" })).not.toBeInTheDocument();
  expect(field).toHaveAttribute("readonly");
  expect(within(panel).queryByRole("button", { name: "New question" })).not.toBeInTheDocument();
  expect(put).not.toHaveBeenCalled();
  await user.click(within(panel).getByRole("button", { name: "Try again" }));
  expect(await within(panel).findByText("Recovered question?")).toBeVisible();
  expect(field).not.toHaveAttribute("readonly");
  expect(load).toHaveBeenCalledTimes(2);
});

it("saves one list at a time, and after a failed save later questions wait for Try again", async () => {
  let finishFirst!: (response: Response) => void;
  const first = new Promise<Response>(resolve => { finishFirst = resolve; });
  let finishSecond!: (response: Response) => void;
  const second = new Promise<Response>(resolve => { finishSecond = resolve; });
  const save = vi.fn(() => new Response(null, { status: 204 }) as Response | Promise<Response>)
    .mockReturnValueOnce(first)
    .mockReturnValueOnce(second);
  const { user, put, service } = openAskReview({ save });
  const { panel } = await openAsk(user);
  await user.click(await within(panel).findByRole("button", { name: suggestions[0] }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(within(panel).getByRole("button", { name: suggestions[1] })).toBeEnabled());
  await user.click(within(panel).getByRole("button", { name: suggestions[1] }));
  expect(put).toHaveBeenCalledTimes(1);
  finishFirst(Response.json({ detail: "The work folder is unavailable." }, { status: 503 }));
  expect(await within(panel).findByRole("alert")).toHaveTextContent(
    "Questions not saved. The work folder is unavailable.",
  );
  await waitFor(() => expect(within(panel).getAllByText(noAnswerMessage)).toHaveLength(2));
  expect(put).toHaveBeenCalledTimes(1);

  await user.click(within(panel).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
  await user.click(within(panel).getByRole("button", { name: "New question" }));
  expect(put).toHaveBeenCalledTimes(2);
  finishSecond(new Response(null, { status: 204 }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(3));
  const [one, both, empty] = put.mock.calls.map(([document]) => document.content);
  expect(one).toEqual([{ text: suggestions[0], asked_at: expect.any(String) }]);
  expect(both).toEqual(suggestions.slice(0, 2).map(text => ({ text, asked_at: expect.any(String) })));
  expect(empty).toEqual([]);
  expect(service.saved).toEqual(expect.objectContaining({ content: [] }));
  expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps a question another tab saved, in the order the questions were asked", async () => {
  const { user, put, service } = openAskReview();
  const { panel } = await openAsk(user);
  await within(panel).findByRole("heading", { name: "Suggested" });
  // Another tab of this game asks and saves after this one loaded.
  const other = savedQuestion("Asked in another tab?", "2000-01-01T12:00:00Z");
  service.saved = { schema_version: 1, updated_at: other.asked_at, content: [other] };

  await user.click(within(panel).getByRole("button", { name: suggestions[0] }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put.mock.calls[0][0].content).toEqual([other, { text: suggestions[0], asked_at: expect.any(String) }]);
  const conversation = within(panel).getByRole("log");
  await waitFor(() => expect(conversation.textContent).toBe(`${other.text}${notKept}${suggestions[0]}${noAnswerMessage}`));
});

it("keeps a question cleared after a failed save showed it, even one another tab saved", async () => {
  const save = vi.fn((): Response => new Response(null, { status: 204 }));
  save.mockReturnValueOnce(Response.json({ detail: "The work folder is unavailable." }, { status: 503 }));
  const { user, put, service } = openAskReview({ save });
  const { panel } = await openAsk(user);
  await within(panel).findByRole("heading", { name: "Suggested" });
  const other = savedQuestion("Asked in another tab?", "2000-01-01T12:00:00Z");
  service.saved = { schema_version: 1, updated_at: other.asked_at, content: [other] };

  await user.click(within(panel).getByRole("button", { name: suggestions[0] }));
  expect(await within(panel).findByRole("alert")).toHaveTextContent(
    "Questions not saved. The work folder is unavailable.",
  );
  // The failed save read the other tab's question first, so the coach saw it before clearing the list.
  expect(within(panel).getByText(other.text)).toBeVisible();
  await user.click(within(panel).getByRole("button", { name: "New question" }));
  await user.click(within(panel).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
  expect(put.mock.calls[1][0].content).toEqual([]);
  await waitFor(() => expect(within(panel).queryByRole("alert")).not.toBeInTheDocument());
  expect(within(panel).queryByText(other.text)).not.toBeInTheDocument();
});

it("keeps a question cleared that a save wrote although its answer was lost", async () => {
  const box: { service?: { saved: unknown } } = {};
  const save = vi.fn((): Response => new Response(null, { status: 204 }));
  save.mockImplementationOnce((...args: unknown[]) => {
    box.service!.saved = args[0];
    return new Response("Bad Gateway", { status: 502 });
  });
  const { user, put, service } = openAskReview({ save });
  box.service = service;
  const { panel } = await openAsk(user);
  await user.click(await within(panel).findByRole("button", { name: suggestions[0] }));
  expect(await within(panel).findByRole("alert")).toHaveTextContent("Questions not saved.");
  expect(service.saved).toEqual(expect.objectContaining({ content: [expect.objectContaining({ text: suggestions[0] })] }));

  await user.click(within(panel).getByRole("button", { name: "New question" }));
  await user.click(within(panel).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2));
  expect(put.mock.calls[1][0].content).toEqual([]);
  await waitFor(() => expect(within(panel).queryByRole("alert")).not.toBeInTheDocument());
  expect(within(panel).queryByText(suggestions[0], { selector: ".ask-question" })).not.toBeInTheDocument();
});

it("reads and saves the questions inside the same game lock as the browser's other tabs", async () => {
  let held = false;
  const request = vi.fn(async (_name: string, save: () => Promise<void>) => {
    held = true;
    try {
      await save();
    } finally {
      held = false;
    }
  });
  vi.stubGlobal("navigator", { locks: { request } });
  const requests: [string, boolean][] = [];
  const { user } = openAskReview({
    load: () => { requests.push(["GET", held]); return noDrawings(); },
    save: () => { requests.push(["PUT", held]); return new Response(null, { status: 204 }); },
  });
  const { panel } = await openAsk(user);
  await user.click(await within(panel).findByRole("button", { name: suggestions[0] }));
  await waitFor(() => expect(requests).toHaveLength(3));

  expect(request).toHaveBeenCalledExactlyOnceWith(`team-scouter-questions:${inventedGame.id}`, expect.any(Function));
  expect(requests).toEqual([["GET", false], ["GET", true], ["PUT", true]]);
});

it("New question clears the questions this tab showed but keeps one another tab saved since", async () => {
  const mine = savedQuestion("Asked here?", "2000-01-01T12:00:00Z");
  const { user, put, service } = openAskReview({ saved: { schema_version: 1, updated_at: mine.asked_at, content: [mine] } });
  const { panel } = await openAsk(user);
  expect(await within(panel).findByText(mine.text)).toBeVisible();
  const other = savedQuestion("Asked in another tab?", "2000-01-01T12:05:00Z");
  service.saved = { schema_version: 1, updated_at: other.asked_at, content: [mine, other] };

  await user.click(within(panel).getByRole("button", { name: "New question" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put.mock.calls[0][0].content).toEqual([other]);
  expect(await within(panel).findByText(other.text)).toBeVisible();
  expect(within(panel).queryByText(mine.text)).not.toBeInTheDocument();
});

it("doesn't save over questions that became unreadable after they loaded", async () => {
  const { user, put, service } = openAskReview();
  const { panel } = await openAsk(user);
  await within(panel).findByRole("heading", { name: "Suggested" });
  service.saved = { ...askDocument("Saved by a newer version?"), schema_version: 2 };

  await user.click(within(panel).getByRole("button", { name: suggestions[0] }));
  expect(await within(panel).findByRole("alert")).toHaveTextContent("Questions not saved. The saved "
    + "questions for this game could not be read, so they were not replaced. Your latest changes are not saved yet.");
  expect(put).not.toHaveBeenCalled();
  expect(service.saved).toEqual(expect.objectContaining({ schema_version: 2 }));

  service.saved = undefined;
  await user.click(within(panel).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(within(panel).queryByRole("alert")).not.toBeInTheDocument());
  expect(put).toHaveBeenCalledTimes(1);
});

it("starts a new list with New question when a save finds the saved questions unreadable", async () => {
  const { user, put, service } = openAskReview({ saved: askDocument("Saved question?") });
  const { panel, field } = await openAsk(user);
  expect(await within(panel).findByText("Saved question?")).toBeVisible();
  service.saved = { ...askDocument("Saved by a newer version?"), schema_version: 2 };

  await user.click(within(panel).getByRole("button", { name: suggestions[0] }));
  expect(await within(panel).findByRole("alert")).toHaveTextContent("Questions not saved. The saved "
    + "questions for this game could not be read, so they were not replaced. Your latest changes are not saved yet. "
    + "To start a new list in their place, choose New question.");
  expect(put).not.toHaveBeenCalled();

  await user.click(within(panel).getByRole("button", { name: "New question" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put.mock.calls[0][0].content).toEqual([]);
  expect(service.saved).toEqual(expect.objectContaining({ schema_version: 1, content: [] }));
  await waitFor(() => expect(within(panel).queryByRole("alert")).not.toBeInTheDocument());
  expect(within(panel).getByRole("heading", { name: "Suggested" })).toBeVisible();
  expect(field).not.toHaveAttribute("readonly");
});

it("offers New question again when New question itself finds the saved questions unreadable", async () => {
  const { user, put, service } = openAskReview({ saved: askDocument("Saved question?") });
  const { panel } = await openAsk(user);
  expect(await within(panel).findByText("Saved question?")).toBeVisible();
  service.saved = { ...askDocument("Saved by a newer version?"), schema_version: 2 };

  await user.click(within(panel).getByRole("button", { name: "New question" }));
  expect(await within(panel).findByRole("alert")).toHaveTextContent(
    "The saved questions for this game could not be read, so they were not replaced. Your latest changes are not "
    + "saved yet. To start a new list in their place, choose New question.",
  );
  expect(put).not.toHaveBeenCalled();
  await user.click(within(panel).getByRole("button", { name: "New question" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put.mock.calls[0][0].content).toEqual([]);
  await waitFor(() => expect(within(panel).queryByRole("alert")).not.toBeInTheDocument());
  expect(within(panel).getByRole("heading", { name: "Suggested" })).toBeVisible();
  expect(within(panel).queryByRole("button", { name: "New question" })).not.toBeInTheDocument();
});

it("offers New question when the service can't read the saved questions file", async () => {
  const unreadableFile = () => Response.json({ detail: "The saved work could not be read." }, { status: 503 });
  const { user, put } = openAskReview({ load: unreadableFile });
  const { panel, field } = await openAsk(user);
  expect(await within(panel).findByRole("alert")).toHaveTextContent("Earlier questions unreadable");
  expect(field).toHaveAttribute("readonly");
  await user.type(field, "Do not overwrite{Enter}");
  expect(put).not.toHaveBeenCalled();

  await user.click(within(panel).getByRole("button", { name: "New question" }));
  expect(field).not.toHaveAttribute("readonly");
  await waitFor(() => expect(put).toHaveBeenCalledWith(expect.objectContaining({ content: [] })));
});

it("closes the Heatmap's game picker when Ask opens over it, and it stays closed after", async () => {
  const { user } = openAskReview();
  await user.click(await screen.findByRole("tab", { name: "Heatmap" }));
  const filters = screen.getByRole("complementary", { name: "Heatmap filters" });
  const games = within(filters).getByRole("button", { name: "Select games" });
  await user.click(games);
  const picker = await screen.findByRole("dialog", { name: /^Games in the heat map/ });
  expect(picker).toBeVisible();

  // The Ask button lies above the picker's backdrop, so it takes the click.
  const { opener, panel, field } = await openAsk(user);
  expect(panel).toBeVisible();
  expect(field).toHaveFocus();
  expect(picker).not.toBeInTheDocument();
  expect(games).toHaveAttribute("aria-expanded", "false");

  await user.click(opener);
  expect(opener).toHaveFocus();
  expect(screen.queryByRole("dialog", { name: /^Games in the heat map/ })).not.toBeInTheDocument();
  expect(games).toHaveAttribute("aria-expanded", "false");
});

it("closes Ask on a view tab like any other tab, uses the Economy context and leaves the Heatmap filter mounted", async () => {
  const { user, get } = openAskReview();
  await user.click(await screen.findByRole("tab", { name: "Stats" }));
  const stats = screen.getByRole("region", { name: "Stats" });
  await user.click(within(stats).getByRole("tab", { name: "Economy" }));
  const { opener, panel } = await openAsk(user);
  expect(stats.closest(".review-view-panel")).toHaveAttribute("inert");
  expect(within(panel).getByText("About: Economy")).toBeVisible();
  expect(suggestedQuestions(panel).map(button => button.textContent)).toEqual([suggestions[2], ...suggestions.slice(0, 2)]);

  // Ask is one of the tabs, so choosing a view tab shows that view instead. Opening Ask again keeps the view behind it.
  for (const [tab, sideClass] of [["Utility", ".utility-panel"], ["Replay", ".review-side"], ["Heatmap", ".review-heat-side"]]) {
    await user.click(screen.getByRole("tab", { name: tab }));
    expect(screen.queryByRole("complementary", { name: askName })).not.toBeInTheDocument();
    expect(opener).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    await user.click(opener);
    const reopened = screen.getByRole("complementary", { name: askName });
    expect(reopened.parentElement?.querySelector(sideClass)?.closest(".review-view-panel")).toHaveAttribute("inert");
    expect(within(reopened).getByText("About: This game")).toBeVisible();
  }

  await user.click(opener);
  const filters = screen.getByRole("complementary", { name: "Heatmap filters" });
  const kills = within(filters).getByRole("button", { name: "Kills" });
  await user.click(kills);
  expect(kills).toHaveAttribute("aria-pressed", "true");
  await user.click(opener);
  expect(filters.closest(".review-view-panel")).toHaveAttribute("inert");
  await user.click(opener);
  expect(filters.closest(".review-view-panel")).not.toHaveAttribute("inert");
  expect(within(filters).getByRole("button", { name: "Kills" })).toBe(kills);
  expect(kills).toHaveAttribute("aria-pressed", "true");
  expect(get).toHaveBeenCalledTimes(1);
});

it("keeps letters, Space, arrows and brackets typed in Ask out of the review shortcuts", async () => {
  const { user } = openAskReview();
  const { field } = await openAsk(user);
  await waitForTimeline();
  mockFrames();
  const move = screen.getByRole("button", { name: "Move" });
  await waitFor(() => expect(move).toBeEnabled());
  await waitFor(() => expect(field).not.toHaveAttribute("readonly"));

  fireEvent.change(scrubber(), { target: { value: "8" } });
  for (const key of ["p", "l", "a", "r", "c", "e", "v", "t", " ", "[", "]", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    fireEvent(field, event);
    expect(event.defaultPrevented).toBe(false);
    expect(move).toHaveAttribute("aria-pressed", "true");
    expect(playbackButton("Play")).toBeVisible();
    expect(scrubber()).toHaveValue("8");
    expectRound(12);
  }
  await user.keyboard("p [[]");
  expect(field).toHaveValue("p []");
  expect(field).toHaveFocus();
});

it("swaps Ask and the evaluation in the column beside the map, keeping what was typed in Ask", async () => {
  const { user } = openAskReview();
  const { opener, panel, field } = await openAsk(user);
  await user.type(field, "Invented question");
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  expect(await screen.findByRole("region", { name: "Evaluation" })).toBeVisible();
  expect(panel).not.toBeVisible();
  expect(opener).toHaveAttribute("aria-expanded", "false");

  await user.click(screen.getByRole("tab", { name: askName }));
  expect(screen.queryByRole("region", { name: "Evaluation" })).not.toBeInTheDocument();
  expect(panel).toBeVisible();
  expect(opener).toHaveAttribute("aria-expanded", "true");
  expect(field).toHaveValue("Invented question");
});

it("asks before the page closes while a question is waiting to be saved or failed to save", async () => {
  const leave = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  let finishFirst!: (response: Response) => void;
  const save = vi.fn(() => new Response(null, { status: 204 }) as Response | Promise<Response>)
    .mockReturnValueOnce(new Promise<Response>(resolve => { finishFirst = resolve; }));
  const { user, put } = openAskReview({ save });
  const { panel } = await openAsk(user);
  expect(leave()).toBe(false);

  await user.click(await within(panel).findByRole("button", { name: suggestions[0] }));
  expect(leave()).toBe(true);
  finishFirst(Response.json({ detail: "The work folder is unavailable." }, { status: 503 }));
  expect(await within(panel).findByRole("alert")).toHaveTextContent("Questions not saved.");
  expect(leave()).toBe(true);

  await user.click(within(panel).getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(within(panel).queryByRole("alert")).not.toBeInTheDocument());
  expect(put).toHaveBeenCalledTimes(2);
  expect(leave()).toBe(false);
});

// An invented game played before `detail`, with an id that needs encoding.
const earlier = {
  ...detail,
  game: { ...detail.game, id: "invented:earlier#one/two", started_at: "2029-12-24T12:00:00Z", map: "Bind" },
} satisfies components["schemas"]["GameDetail"];
const reviewOf = (id: string) => `/library/games/${encodeURIComponent(id)}`;

/** The review of both invented games. Little homie's one fact counts a round of each. */
function openGames(entry: InitialEntry) {
  const tick = (game_id: string, round_number: number, seconds: number | null) =>
    ({ game_id, round_number, seconds, found: true, missing: {} });
  const answer = { status: "answered", left_out: false, claims: [{
    text: "North won 2 of 2 rounds.", rounds: [], tool: "round_results", opens_in: "chat", filters: {}, counted_over: "North",
    not_counted: [], count: 2, out_of: 2, view: null, marks: [], missing: {},
    ticks: [tick(detail.game.id, 12, 20), tick(earlier.game.id, 13, 39.5)],
  }] } satisfies components["schemas"]["Answer"];
  const saved = new Map<string, string>();
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    if (url.startsWith("/api/work/") && options?.method === "PUT") {
      saved.set(url, String(options.body));
      return new Response(null, { status: 204 });
    }
    if (url.startsWith("/api/work/")) return saved.has(url) ? new Response(saved.get(url)) : noDrawings();
    if (url.endsWith("/ask")) return Response.json(answer);
    const game = [detail, earlier].find(({ game: { id } }) => url.startsWith(`/api/games/${encodeURIComponent(id)}`));
    if (!game) return Response.json({ detail: "Game not found." }, { status: 404 });
    return url.includes("/rounds/")
      ? Response.json({ ...await emptyTimeline(Number(url.split("/").at(-1))).json(), game_id: game.game.id })
      : Response.json(game);
  }));
  const router = createMemoryRouter([{ path: "/library/games/:gameId", element: <GameReview /> }], { initialEntries: [entry] });
  render(<RouterProvider router={router} />);
  return { router, user: userEvent.setup() };
}

it("opens at the round and moment in its address", async () => {
  openGames(`${reviewOf(detail.game.id)}?round=13&seconds=39.5`);
  await waitFor(() => expectRound(13));
  expect(scrubber()).toHaveValue("39.5");
  expect(screen.queryByRole("link", { name: /^Back to/ })).not.toBeInTheDocument();
  cleanup();

  openGames(`${reviewOf(detail.game.id)}?round=13`);
  await waitFor(() => expectRound(13));
  expect(scrubber()).toHaveValue("0");
  cleanup();

  // Never past the round's recorded end.
  openGames(`${reviewOf(detail.game.id)}?round=13&seconds=500`);
  await waitFor(() => expectRound(13));
  expect(scrubber()).toHaveValue("90");
});

it.each(["round=99&seconds=5", "round=&seconds=5", "round=13&seconds=soon", "round=13&seconds=-5", "seconds=5"])(
  "opens as usual when its address says %s", async (search) => {
    openGames(`${reviewOf(detail.game.id)}?${search}`);
    await waitFor(() => expectRound(12));
    expect(scrubber()).toHaveValue("0");
  });

it("offers the way back when the other game can't be opened", async () => {
  const to = `${reviewOf(detail.game.id)}?round=13&seconds=25`;
  const { user } = openGames({
    pathname: reviewOf("invented:gone"), search: "?round=3", state: { back: { name: "North vs South", to, visit: { ask: true } } },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("Game not found.");
  await user.click(screen.getByRole("link", { name: "Back to North vs South" }));
  expect(await screen.findByRole("complementary", { name: askName })).toBeVisible();
  expect(scrubber()).toHaveValue("25");
});

it("opens another game at a round behind an answer, and comes back to where the coach was with Ask open", async () => {
  const { router, user } = openGames(reviewOf(detail.game.id));
  await waitFor(() => expectRound(12));
  await pickRound(user, "Round 13, North");
  fireEvent.change(scrubber(), { target: { value: "25" } });
  const { panel, field } = await openAsk(user);
  await waitFor(() => expect(field).not.toHaveAttribute("readonly"));
  await user.type(field, "How many rounds did North win?{Enter}");
  const tick = { name: "Round 13: yes, in another game" };
  const link = await within(panel).findByRole("link", tick);
  // With no styles here the whole panel scrolls, as in the narrow layout.
  const conversation = () => document.querySelector(".ask-panel")!;
  conversation().scrollTop = 40;
  fireEvent.scroll(conversation());
  await user.click(link);

  const backToFirst = { name: "Back to North vs South - Ascent, 1 Jan 2030" };
  const back = await screen.findByRole("link", backToFirst);
  expect(router.state.location.pathname).toBe(reviewOf(earlier.game.id));
  expectRound(13);
  expect(scrubber()).toHaveValue("39.5");
  expect(screen.getByRole("tab", { name: "Replay" })).toHaveFocus();
  expect(screen.queryByRole("complementary", { name: askName })).not.toBeInTheDocument();

  async function expectFirstGame() {
    const reopened = await screen.findByRole("complementary", { name: askName });
    expect(await within(reopened).findByText("North won 2 of 2 rounds.")).toBeVisible();
    expect(router.state.location.pathname).toBe(reviewOf(detail.game.id));
    expectRound(13);
    expect(scrubber()).toHaveValue("25");
    expect(conversation().scrollTop).toBe(40);
    expect(screen.queryByRole("link", { name: /^Back to/ })).not.toBeInTheDocument();
    return reopened;
  }
  await user.click(back);
  const reopened = await expectFirstGame();

  // The browser's own Back lands in the same place.
  await user.click(within(reopened).getByRole("link", tick));
  await screen.findByRole("link", backToFirst);
  await act(() => router.navigate(-1));
  await expectFirstGame();
});

it("keeps the shared game in the way back from another game's round", async () => {
  const { router, user } = openGames(`${reviewOf(detail.game.id)}?room=invented-room`);
  await waitFor(() => expectRound(12));
  const { panel, field } = await openAsk(user);
  await waitFor(() => expect(field).not.toHaveAttribute("readonly"));
  await user.type(field, "How many rounds did North win?{Enter}");
  await user.click(await within(panel).findByRole("link", { name: "Round 13: yes, in another game" }));

  await user.click(await screen.findByRole("link", { name: "Back to North vs South - Ascent, 1 Jan 2030" }));
  await screen.findByRole("complementary", { name: askName });
  expect(router.state.location.pathname).toBe(reviewOf(detail.game.id));
  expect(new URLSearchParams(router.state.location.search).get("room")).toBe("invented-room");
  expectRound(12);
});

it("names the game's two teams and map in the browser's tab", async () => {
  openGames(reviewOf(earlier.game.id));
  await waitFor(() => expect(document.title).toBe("North vs South - Bind | Team Scouter"));
});
