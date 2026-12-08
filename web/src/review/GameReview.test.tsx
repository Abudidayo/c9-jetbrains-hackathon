import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { GameReview } from "./GameReview";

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
  vi.unstubAllGlobals();
});

const gamePath = `/games/${encodeURIComponent(inventedGame.id)}`;

function emptyTimeline(number: number) {
  return Response.json({
    game_id: inventedGame.id, round_number: number, players: [], events: [], missing: {},
  } satisfies components["schemas"]["Timeline"]);
}

function openReview(
  response: Response,
  myTeam = Response.json({ detail: "No saved work here yet." }, { status: 404 }),
  loadRound: (number: number) => Response | Promise<Response> = emptyTimeline,
) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === `/api${gamePath}`) return response;
    if (url === "/api/work/my-team") return myTeam;
    if (url.startsWith(`/api${gamePath}/rounds/`)) return loadRound(Number(url.split("/").at(-1)));
    throw new Error(`Unexpected URL: ${url}`);
  }));
  render(
    <MemoryRouter initialEntries={[`/library${gamePath}`]}>
      <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

it("shows the teams in game order around their labelled score, with the map and date", async () => {
  openReview(Response.json(detail));
  const heading = await screen.findByRole("heading", { level: 1 });
  expect(heading).toHaveAccessibleName("North Rounds won 13 - 4 South");
  expect(within(heading).getByText("Rounds won")).toBeVisible();
  const header = within(screen.getByRole("banner"));
  expect(header.getByText("Ascent")).toBeVisible();
  expect(header.getByText("1 Jan 2030")).toHaveAttribute("datetime", detail.game.started_at);
});

it("shows the full recorded stage, tournament and team names in the review header", async () => {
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
  const header = within(screen.getByRole("banner"));
  expect(header.getByText(event)).toBeVisible();
  expect(header.getByText(stage)).toBeVisible();
});

it("says when the tournament and stage are missing", async () => {
  openReview(Response.json({ ...detail, game: { ...detail.game, event: null, stage: null } }));

  const header = within(await screen.findByRole("banner"));
  expect(header.getByText("Tournament unavailable")).toBeVisible();
  expect(header.getByText("Stage unavailable")).toBeVisible();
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
      at: `${start}00.123456Z`, alive: true, abilities: [], missing: {},
    };
    return Response.json({
      game_id: inventedGame.id, round_number: number, events: [], missing: {},
      players: number === 12 ? [
        player,
        { ...player, player_id: "fern", name: "Fern", team_id: "a" },
        { ...player, at: `${start}05.123456Z`, alive: false },
      ] : [{ ...player, player_id: "reed", name: "Reed" }],
    } satisfies components["schemas"]["Timeline"]);
  });
  const user = openReview(Response.json({ ...detail, rounds }), Response.json({ team_id: "b" }), loadRound);
  const map = within(await screen.findByRole("figure", { name: "Ascent round map" }));
  expect(map.getByRole("button", { name: /Lark/ })).toHaveAttribute("data-team", "coach");
  expect(map.getByRole("button", { name: /Fern/ })).toHaveAttribute("data-team", "opponent");
  expect(map.getByRole("button", { name: /Lark/ })).toHaveAttribute("data-dead", "false");
  fireEvent.change(screen.getByRole("slider", { name: "Time in round" }), { target: { value: 5 } });
  expect(map.getByRole("button", { name: /Lark/ })).toHaveAttribute("data-dead", "true");
  expect(loadRound.mock.calls).toEqual([[12]]);

  await user.click(screen.getByRole("radio", { name: "Round 13, North" }));
  expect(await screen.findByRole("button", { name: /Reed/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /Lark/ })).not.toBeInTheDocument();
  expect(loadRound.mock.calls).toEqual([[12], [13]]);
});

it("explains loading, a failed round request and a round without positions", async () => {
  let finishRequest!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { finishRequest = resolve; });
  const user = openReview(Response.json(detail), undefined, (number) => number === 12 ? pending : emptyTimeline(number));
  expect(await screen.findByText("Loading round 12...")).toBeVisible();
  finishRequest(Response.json({ detail: "Round not found." }, { status: 404 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load round 12. Round not found.");
  await user.click(screen.getByRole("radio", { name: "Round 13, North" }));
  expect(await screen.findByText("No player positions for this round.")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("distinguishes a round with only null positions from one with a later recorded position", async () => {
  const user = openReview(Response.json(detail), undefined, (number) => {
    const player = {
      player_id: "lark", name: "Lark", team_id: "b", agent: "Sage", alive: true, abilities: [],
      at: `2030-01-01T${number}:00:02Z`, position: null, missing: { position: "No coordinates recorded." },
    };
    return Response.json({
      game_id: inventedGame.id, round_number: number, events: [], missing: {},
      players: [player, {
        ...player, at: `2030-01-01T${number}:00:08Z`,
        ...(number === 13 && { position: { x: 100, y: 200 }, missing: {} }),
      }],
    } satisfies components["schemas"]["Timeline"]);
  });
  const replay = within(await screen.findByRole("region", { name: "Replay map" }));
  const clock = screen.getByRole("slider", { name: "Time in round" });
  expect(await replay.findByText("No player positions for this round.")).toBeVisible();
  expect(replay.queryByText("No player positions yet.")).not.toBeInTheDocument();
  fireEvent.change(clock, { target: { value: 8 } });
  expect(replay.getByText("No player positions for this round.")).toBeVisible();
  expect(replay.queryByText("No player positions yet.")).not.toBeInTheDocument();

  await user.click(screen.getByRole("radio", { name: "Round 13, North" }));
  expect(await replay.findByText("No player positions yet.")).toBeVisible();
  expect(replay.queryByText("No player positions for this round.")).not.toBeInTheDocument();
  fireEvent.change(clock, { target: { value: 8 } });
  expect(replay.getByRole("button", { name: /Lark/ })).toBeVisible();
  expect(replay.queryByText("No player positions yet.")).not.toBeInTheDocument();
});

it.each([
  ["05.800000", "05.900000", "05.900001", "0:05.9"],
  ["00.000001", "00.000001", "00.000002", "0:00.000001"],
])("reaches the last position at %s and stops at the recorded end", async (last, end, after, label) => {
  const at = (second: string) => `2030-01-01T12:00:${second}Z`;
  const player = {
    player_id: "lark", name: "Lark", agent: "Sage", team_id: "b", position: { x: 100, y: 200 },
    at: at(last), alive: true, abilities: [], missing: {},
  };
  openReview(Response.json({
    ...detail, rounds: [{ ...detail.rounds[0], started_at: at("00"), ended_at: at(end) }],
  }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, players: [player, { ...player, at: at(after), alive: false }],
    events: [], missing: {},
  } satisfies components["schemas"]["Timeline"]));

  const map = within(await screen.findByRole("figure", { name: "Ascent round map" }));
  expect(map.queryByRole("button", { name: /Lark/ })).not.toBeInTheDocument();
  const clock = screen.getByRole<HTMLInputElement>("slider", { name: "Time in round" });
  fireEvent.change(clock, { target: { value: clock.max } });
  expect(map.getByRole("button", { name: /Lark/ })).toHaveAttribute("data-dead", "false");
  expect(clock).toHaveAttribute("aria-valuetext", label);
});

it.each([{ players: null }, { players: [] }, { players: [{
  player_id: "lark", name: "Lark", team_id: "b", agent: "Sage", at: detail.rounds[0].started_at,
  alive: true, position: null, abilities: [], missing: { position: "No position recorded." },
}] }])("reports missing positions alongside the other missing replay data (%#)", async ({ players }) => {
  openReview(Response.json({
    ...detail, game: { ...detail.game, teams: [], map: null },
    rounds: [{ ...detail.rounds[0], started_at: null }],
  }), undefined, number => Response.json({
    game_id: inventedGame.id, round_number: number, players, events: [], missing: {},
  }));
  const replay = within(await screen.findByRole("region", { name: "Replay map" }));
  expect(await replay.findByText("The start time for this round is unavailable.")).toBeVisible();
  expect(replay.getByText("No player positions for this round.")).toBeVisible();
  expect(replay.getByText("The teams for this round are unknown.")).toBeVisible();
  expect(replay.getByText("Map name unavailable.")).toBeVisible();
});

it("keeps the chosen round and time across every view, including keyboard navigation", async () => {
  const user = openReview(Response.json(detail));
  const first = await screen.findByRole("radio", { name: "Round 12, North" });
  const next = screen.getByRole("radio", { name: "Round 13, North" });
  expect(first).toBeChecked();
  await waitFor(() => expect(first.parentElement).toHaveAttribute("data-team", "coach"));
  expect(next.parentElement).toHaveAttribute("data-team", "coach");
  expect(next.parentElement).toHaveAttribute("data-after-half", "true");
  const clock = screen.getByRole("slider", { name: "Time in round" });
  fireEvent.change(clock, { target: { value: 10 } });

  first.focus();
  await user.keyboard("{ArrowRight}");
  expect(next).toHaveFocus();
  expect(next).toBeChecked();
  expect(clock).toHaveValue("0");
  fireEvent.change(clock, { target: { value: 42 } });

  screen.getByRole("tab", { name: "Replay" }).focus();
  for (const name of ["Utility", "Stats", "Heatmap", "Evaluations", "Replay"]) {
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name, selected: true })).toHaveFocus();
    const panel = screen.getByRole("tabpanel", { name });
    expect(within(panel).getByRole("heading", { name: "Round 13" })).toBeVisible();
    expect(next).toBeChecked();
    expect(clock).toHaveValue("42");
  }
});

it("uses the saved team's blue and leaves missing winners and times unknown", async () => {
  openReview(Response.json({
    ...detail,
    game: { ...detail.game, teams: detail.game.teams.map((team) => ({ ...team, rounds_won: null })) },
    rounds: [
      { ...detail.rounds[0], winner_team_id: null, started_at: null },
      detail.rounds[1],
    ],
  }), Response.json({ team_id: "b" }));
  const unknown = await screen.findByRole("radio", { name: "Round 12, winner unknown" });
  expect(unknown.parentElement).not.toHaveAttribute("data-team");
  await waitFor(() => expect(screen.getByRole("radio", { name: "Round 13, North" }).parentElement)
    .toHaveAttribute("data-team", "opponent"));
  const legend = within(screen.getByRole("list", { name: "Team colours" }));
  expect(legend.getByText("South")).toHaveAttribute("data-team", "coach");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("? - ?");
  expect(screen.getByText("Round time unavailable")).toBeVisible();
  expect(screen.queryByRole("slider")).not.toBeInTheDocument();
});

it("distinguishes both teams throughout the review when the saved team is not playing", async () => {
  openReview(Response.json({
    ...detail,
    rounds: [detail.rounds[0], { ...detail.rounds[1], winner_team_id: "b" }],
  }), Response.json({ team_id: "invented-third-team" }));
  const header = within(await screen.findByRole("heading", { level: 1 }));
  const legend = within(screen.getByRole("list", { name: "Team colours" }));
  for (const [name, colour, round] of [["North", "coach", 12], ["South", "opponent", 13]] as const) {
    const cell = screen.getByRole("radio", { name: `Round ${round}, ${name}` });
    await waitFor(() => expect(cell.parentElement).toHaveAttribute("data-team", colour));
    expect(header.getByText(name)).toHaveAttribute("data-team", colour);
    expect(legend.getByText(name)).toHaveAttribute("data-team", colour);
  }
});

it("reports a failed team lookup and still gives the two teams different colours", async () => {
  openReview(Response.json(detail), Response.json({ detail: "Storage unavailable." }, { status: 503 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your team colours.");
  const legend = within(screen.getByRole("list", { name: "Team colours" }));
  expect(legend.getByText("North")).toHaveAttribute("data-team", "coach");
  expect(legend.getByText("South")).toHaveAttribute("data-team", "opponent");
});

it("shows the service error when the game is unavailable", async () => {
  openReview(Response.json({ detail: "Game not found." }, { status: 404 }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Game not found.");
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
});
