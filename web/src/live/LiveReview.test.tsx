import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler, useState, type ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { personLeft } from "../api/client";
import { inventedGame } from "../api/fixtures";
import type { components } from "../api/schema";
import { HeaderPeopleSlot } from "../headerSlot";
import { GameReview } from "../review/GameReview";
import { RoomContext, type Room, type RoomState } from "../share/room";
import type { LivePerson, LiveSpot, ToPage } from "./messages";
import { FakeSocket } from "./testing";
import { pickRound } from "../review/roundPlayer.testing";

// Invented, partial practice game with two recorded rounds.
const detail = {
  game: { ...inventedGame, teams: [{ id: "a", name: "North", rounds_won: 13, missing: {} }, { id: "b", name: "South", rounds_won: 4, missing: {} }] },
  rounds: [12, 13].map((number) => ({
    number, started_at: `2030-01-01T${number}:00:00Z`, ended_at: `2030-01-01T${number}:01:30Z`, winner_team_id: "a",
    end_reason: null, score_after: [{ team_id: "a", rounds_won: number - 4 }, { team_id: "b", rounds_won: 4 }],
    teams: ["a", "b"].map((team_id) => ({ team_id, side: "attack", credits: null, loadout_value: null, missing: {} })),
    missing: {},
  })),
  missing: {},
} satisfies components["schemas"]["GameDetail"];

const gamePath = `/games/${encodeURIComponent(inventedGame.id)}`;
const room: Room = { id: "room-1", game_id: inventedGame.id, role: "edit", owner: "Ann", members: [], grant: "signed" };
const question = "Where did South lose the B site retake?";

const spot = (change: Partial<LiveSpot> = {}): LiveSpot => ({
  tab: "Replay", round_number: 12, seconds: 5, playing: false, speed: 1, evaluation: "closed", ...change,
});
const sam = (change: Partial<LivePerson> = {}): LivePerson => ({
  id: "sam", name: "Sam", role: "edit", colour: 2, spot: spot(), spot_age: null, cursor: null, typing: null, ...change,
});

type Drawn = { id: string; kind: string; colour: string; size: string; points: { x: number; y: number }[]; place?: string };
let savedDrawings: Drawn[] = [];
const fetched: string[] = [];
let down = false;
// The service refuses every save of the drawings, as it does for someone who can only view.
let refused = false;
// The service is too busy to send a round's frames.
let roundsBusy = false;
// A round's frames arrive once this settles.
let roundsWait: Promise<unknown> = Promise.resolve();
// A heat map on attack arrives once this settles.
let attackWait: Promise<unknown> = Promise.resolve();

/** An invented heat map with nobody on it, for the filters asked. */
function heatAnswer(url: string) {
  const asked = new URL(url, "http://localhost").searchParams;
  const rounds = asked.getAll("round").map(Number);
  const scope = { games: [], round_count: 0 };
  return Response.json({
    game_ids: [inventedGame.id], map: inventedGame.map, counted_over: scope, excluded_rounds: [], unassigned: 0,
    unassigned_by_kind: [], teams: [],
    rule: { unit: "moments", cell_size: 400, lead_seconds: 2, summary: "Invented rule." },
    grid: { cell_size: 400, bounds: { min_x: -4000, max_x: 4000, min_y: -4000, max_y: 4000 }, missing: {} },
    filters: { side: asked.get("side") as "attacker" | "defender" | null,
      part: asked.get("part") as "before_plant" | "after_plant" | null, rounds: rounds.length ? rounds : null, team_id: null,
      player_ids: null, show: ["positions", "kills", "deaths"] },
  } satisfies components["schemas"]["HeatStats"]);
}

beforeEach(() => {
  FakeSocket.reset();
  savedDrawings = [];
  fetched.length = 0;
  down = false;
  refused = false;
  roundsBusy = false;
  roundsWait = Promise.resolve();
  attackWait = Promise.resolve();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    fetched.push(`${options?.method ?? "GET"} ${url}`);
    if (url === `/api${gamePath}`) return Response.json(detail);
    if (url === "/api/rooms/room-1/ticket") return Response.json({ ticket: "ticket-1", url: null });
    if (url === `/api/work${gamePath}/drawings`) {
      if (down) throw new TypeError("Failed to fetch");
      if (options?.method === "PUT") {
        if (refused) return Response.json({ detail: "Only people who can edit this game can save it." }, { status: 403 });
        savedDrawings = JSON.parse(String(options.body)).content;
        return new Response(null, { status: 204, headers: { ETag: `"${savedDrawings.length}"` } });
      }
      return Response.json({ schema_version: 2, updated_at: "2030-01-01T00:00:00Z", content: savedDrawings },
        { headers: { ETag: `"${savedDrawings.length}"` } });
    }
    if (url.startsWith("/api/work")) return Response.json({ detail: "No saved work here yet." }, { status: 404 });
    if (url.startsWith(`/api${gamePath}/stats/heatmap`)) {
      if (url.includes("side=attacker")) await attackWait;
      return heatAnswer(url);
    }
    if (url.startsWith(`/api${gamePath}/rounds/`)) {
      await roundsWait;
      if (roundsBusy) return Response.json({ detail: "Busy." }, { status: 503 });
      return Response.json({ game_id: inventedGame.id, round_number: Number(url.split("/").at(-1)), players: [], events: [],
        missing: {}, alive: [], star_uses: [] });
    }
    throw new Error(`Unexpected URL: ${url}`);
  }));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  // A question still being typed to little homie stays in the page for the same person. The next test is someone else.
  personLeft();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The page around the review, as the app gives it: the top bar's place for people, and the room. */
function Page({ shared, children }: { shared: Room | null; children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [current, setCurrent] = useState(shared);
  const state: RoomState = { room: current, canEdit: current?.role !== "view", setRoom: setCurrent };
  return (
    <RoomContext value={state}>
      <div ref={setSlot} data-testid="people-slot" />
      <p data-testid="members">
        {current?.members.map((member) => `${member.name ?? member.email} ${member.joined ? "joined" : "invited"}`).join(", ")}
      </p>
      <HeaderPeopleSlot value={slot}>{children}</HeaderPeopleSlot>
    </RoomContext>
  );
}

let commits = 0;

function openShared(shared: Room | null = room) {
  commits = 0;
  render(
    <Page shared={shared}>
      <Profiler id="review" onRender={() => { commits++; }}>
        <MemoryRouter initialEntries={[`/library${gamePath}`]}>
          <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
        </MemoryRouter>
      </Profiler>
    </Page>,
  );
  return userEvent.setup();
}

async function joined(people: LivePerson[] = [sam()], role: Room["role"] = "edit") {
  await screen.findByRole("region", { name: "Round player" });
  await waitFor(() => expect(FakeSocket.last?.sent[0]).toEqual({ type: "hello", ticket: "ticket-1" }));
  const socket = FakeSocket.last!;
  act(() => socket.receive({ type: "welcome", you: "me", name: "Me", role, people }));
  return socket;
}

const send = (socket: FakeSocket, message: ToPage) => act(() => socket.receive(message));
const roundShown = () => screen.getByRole("button", { name: /^Round \d+.*, pick a round$/ }).textContent;
const bubbleOf = (name: string) => within(screen.getByTestId("people-slot")).getByRole("button", { name: new RegExp(name) });

it("opens no connection and shows nobody for a game that isn't shared", async () => {
  openShared(null);
  await screen.findByRole("region", { name: "Round player" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(FakeSocket.all).toHaveLength(0);
  expect(fetched.some((request) => request.includes("/rooms/"))).toBe(false);
  expect(screen.getByTestId("people-slot")).toBeEmptyDOMElement();
});

it("says where this page is, and shows the others' bubbles with their name and place beside them", async () => {
  const user = openShared();
  const socket = await joined();
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot).toMatchObject({ tab: "Replay", round_number: 12, playing: false }));
  const bubble = bubbleOf("Sam");
  expect(bubble).toHaveTextContent("S");
  expect(bubble).toHaveAccessibleName("Take control: Sam, Round 12");
  await user.hover(bubble);
  expect(document.querySelector(".live-tip")).toHaveTextContent("SamRound 12");

  await user.click(screen.getByRole("tab", { name: "Heatmap" }));
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot.tab).toBe("Heatmap"));
  expect(socket.of("spot").at(-1)!.spot.heatmap).toBeTruthy();
});

it("shows four bubbles and the rest behind +N", async () => {
  const user = openShared();
  await joined(["a", "b", "c", "d", "e", "f"].map((id, index) => sam({ id, name: `Person ${id}`, colour: index })));
  const slot = within(screen.getByTestId("people-slot"));
  expect(slot.getAllByRole("button", { name: /^Take control/ })).toHaveLength(4);
  await user.click(slot.getByRole("button", { name: "2 more" }));
  const more = screen.getByRole("dialog", { name: "More people" });
  expect(within(more).getAllByRole("button")).toHaveLength(2);
});

it("tells a screen reader who arrives, in a few words, and not who was there as the game opened", async () => {
  openShared();
  const socket = await joined([sam()]);
  const statuses = () => screen.getAllByRole("status").map((status) => status.textContent).join("|");
  expect(statuses()).not.toMatch(/Sam/);
  send(socket, { type: "person", person: sam({ id: "kit", name: "Kit" }) });
  expect(screen.getByText("Kit is here")).toHaveAttribute("role", "status");
  expect(statuses()).not.toMatch(/Sam/);
});

it("tells two people with the same first letter apart", async () => {
  openShared();
  await joined([sam(), sam({ id: "sofia", name: "Sofia", colour: 3 }), sam({ id: "kim", name: "Kim", colour: 4 })]);
  expect(["Sam", "Sofia", "Kim"].map((name) => bubbleOf(name).textContent)).toEqual(["Sa", "So", "K"]);
});

it("counts the person looking too, so everyone sees the same letters", async () => {
  openShared();
  await screen.findByRole("region", { name: "Round player" });
  await waitFor(() => expect(FakeSocket.last?.sent[0]).toEqual({ type: "hello", ticket: "ticket-1" }));
  send(FakeSocket.last!, { type: "welcome", you: "me", name: "Pat", role: "edit", people: [sam({ name: "Priya" })] });
  expect(within(bubbleOf("Priya")).getByText("Pr")).toBeInTheDocument();
});

it("never sends anything about little homie: not Ask being open, the question, or the cursor over it", async () => {
  const user = openShared();
  const socket = await joined();
  await user.click(screen.getByRole("tab", { name: /^Ask/ }));
  const field = await screen.findByRole("textbox", { name: "Ask a question" });
  await user.type(field, question);
  // Over Ask the cursor is nothing at all.
  fireEvent.pointerMove(document.querySelector(".review-map")!, { clientX: 300, clientY: 300 });
  await waitFor(() => expect(socket.of("cursor").at(-1)?.cursor).toBeTruthy());
  fireEvent.pointerMove(field, { clientX: 900, clientY: 300 });
  await waitFor(() => expect(socket.of("cursor").at(-1)?.cursor).toBeNull());
  // While the pencil highlights, nothing goes out either, wherever the pointer is.
  await user.click(screen.getByRole("button", { name: /highlight/i }));
  fireEvent.pointerMove(document.querySelector(".review-map")!, { clientX: 320, clientY: 320 });
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(document.body).toHaveClass("is-highlighting");
  expect(socket.of("cursor").at(-1)?.cursor).toBeNull();

  const everything = JSON.stringify(socket.sent);
  expect(everything).not.toContain(question);
  expect(everything).not.toMatch(/ask|homie|highlight|pencil/i);
  for (const { spot: sent } of socket.of("spot")) {
    expect(Object.keys(sent).sort()).toEqual(
      ["evaluation", "following", "heatmap", "playing", "round_number", "seconds", "speed", "stats", "tab", "utility", "zoom"]);
  }
});

it("moves the others' cursors without drawing the review again", async () => {
  openShared();
  const socket = await joined([sam({ spot: spot() })]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const before = commits;
  for (let step = 0; step < 60; step++) {
    send(socket, { type: "cursor", id: "sam", cursor: { over: "page", x: step / 60, y: .4 } });
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(commits - before).toBe(0);
  const cursor = document.querySelector<HTMLElement>('.live-cursor[data-person="sam"]')!;
  expect(cursor).toHaveTextContent("Sam");
  expect(cursor.closest(".live-cursors")).toHaveAttribute("aria-hidden", "true");
});

it("asks for no frames while no cursor moves, and moves one when what it is over moves", async () => {
  openShared();
  const socket = await joined([sam({ spot: spot() })]);
  const panel = document.querySelector<HTMLElement>(".review-view-panel:not([hidden])")!;
  let top = 100;
  panel.getBoundingClientRect = () => new DOMRect(0, top, 400, 600);
  const cursor = document.querySelector<HTMLElement>('.live-cursor[data-person="sam"]')!;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const frames = vi.spyOn(window, "requestAnimationFrame");
  const restsThen = async () => {
    await wait(500);
    frames.mockClear();
    await wait(200);
    expect(frames).not.toHaveBeenCalled();
  };
  send(socket, { type: "cursor", id: "sam", cursor: { over: "panel", x: .5, y: 50 } });
  await waitFor(() => expect(cursor.style.transform).toBe("translate(200px, 150px)"));
  await restsThen();

  // The page is resized, scrolled, or the panel changes: the cursor glides to where the same point is now, and rests.
  top = 300;
  window.dispatchEvent(new Event("resize"));
  await waitFor(() => expect(cursor.style.transform).toBe("translate(200px, 350px)"));
  await restsThen();
  top = 0;
  panel.dispatchEvent(new Event("scroll"));
  await waitFor(() => expect(cursor.style.transform).toBe("translate(200px, 50px)"));
  await restsThen();
  top = 200;
  panel.append(document.createElement("div"));
  await waitFor(() => expect(cursor.style.transform).toBe("translate(200px, 250px)"));
  await restsThen();
}, 15_000);

it("puts the name beside a cursor on the side that has room, at the window's right and bottom edges", async () => {
  openShared();
  const socket = await joined([sam({ spot: spot() })]);
  const panel = document.querySelector<HTMLElement>(".review-view-panel:not([hidden])")!;
  panel.getBoundingClientRect = () => new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(80);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(17);
  const cursor = document.querySelector<HTMLElement>('.live-cursor[data-person="sam"]')!;
  send(socket, { type: "cursor", id: "sam", cursor: { over: "panel", x: .5, y: window.innerHeight / 2 } });
  await waitFor(() => expect(cursor).not.toHaveAttribute("data-hidden"));
  expect(cursor).not.toHaveAttribute("data-bare");
  expect(cursor).not.toHaveAttribute("data-left");
  expect(cursor).not.toHaveAttribute("data-up");
  send(socket, { type: "cursor", id: "sam", cursor: { over: "panel", x: .99, y: window.innerHeight * .99 } });
  // Once it has glided there.
  await waitFor(() => {
    expect(cursor).toHaveAttribute("data-left");
    expect(cursor).toHaveAttribute("data-up");
  });
});

it("starts a name too long for either side of the cursor at the window's left edge, so its start can be read", async () => {
  openShared();
  const socket = await joined([sam({ spot: spot() })]);
  const panel = document.querySelector<HTMLElement>(".review-view-panel:not([hidden])")!;
  panel.getBoundingClientRect = () => new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  const width = window.innerWidth * .8;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(17);
  const cursor = document.querySelector<HTMLElement>('.live-cursor[data-person="sam"]')!;
  send(socket, { type: "cursor", id: "sam", cursor: { over: "panel", x: .5, y: 100 } });
  await waitFor(() => expect(cursor).not.toHaveAttribute("data-hidden"));
  expect(cursor).toHaveAttribute("data-left");
  // The name ends 2 pixels right of the tip at the left, so it is moved along by what would be off the window, and 4.
  const tip = window.innerWidth / 2;
  expect(cursor).toHaveAttribute("data-shifted");
  expect(cursor.style.getPropertyValue("--name-shift")).toBe(`${4 - (tip + 2 - width)}px`);
  // With room on the left, it ends at the tip again.
  send(socket, { type: "cursor", id: "sam", cursor: { over: "panel", x: .95, y: 100 } });
  await waitFor(() => expect(cursor).not.toHaveAttribute("data-shifted"));
  expect(cursor).toHaveAttribute("data-left");
  expect(cursor.style.getPropertyValue("--name-shift")).toBe("");
});

it("shows only the arrow over the round player, whose buttons the name would cover", async () => {
  openShared();
  const socket = await joined([sam({ spot: spot() })]);
  document.querySelector<HTMLElement>(".round-player")!.getBoundingClientRect = () => new DOMRect(0, 500, 900, 100);
  send(socket, { type: "cursor", id: "sam", cursor: { over: "player", x: .5, y: .5 } });
  const cursor = document.querySelector<HTMLElement>('.live-cursor[data-person="sam"]')!;
  await waitFor(() => expect(cursor).not.toHaveAttribute("data-hidden"));
  expect(cursor).toHaveAttribute("data-bare");
});

it("shows a cursor only to people at the same place", async () => {
  openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13 }) })]);
  send(socket, { type: "cursor", id: "sam", cursor: { over: "page", x: .5, y: .5 } });
  const cursor = document.querySelector<HTMLElement>('.live-cursor[data-person="sam"]')!;
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(cursor).toHaveAttribute("data-hidden");
  send(socket, { type: "spot", id: "sam", spot: spot({ round_number: 12 }) });
  await waitFor(() => expect(cursor).not.toHaveAttribute("data-hidden"));
});

it("takes control: goes to their round and stays with them, with their frame round the page, until Escape", async () => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13, seconds: 30 }) })]);
  expect(roundShown()).toContain("12");
  await user.click(bubbleOf("Sam"));
  await waitFor(() => expect(roundShown()).toContain("13"));
  expect(document.querySelector(".live-frame")).toBeInTheDocument();
  expect(screen.getByRole("slider", { name: "Time in round" })).toHaveValue("30");
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot).toMatchObject({ round_number: 13, following: "sam" }));

  // They go elsewhere; this page goes with them.
  send(socket, { type: "spot", id: "sam", spot: spot({ tab: "Utility", round_number: 13, seconds: 30 }) });
  await waitFor(() => expect(screen.getByRole("tab", { name: "Utility" })).toHaveAttribute("aria-selected", "true"));

  // Pointing at their bubble shows an X; Escape ends take control and leaves the page where it is.
  const bubble = bubbleOf("Sam");
  expect(bubble).toHaveAccessibleName("Stop taking control of Sam");
  await user.keyboard("{Escape}");
  expect(document.querySelector(".live-frame")).toBeNull();
  send(socket, { type: "spot", id: "sam", spot: spot({ tab: "Stats", round_number: 12 }) });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.getByRole("tab", { name: "Utility" })).toHaveAttribute("aria-selected", "true");
});

it("ends take control when the page goes somewhere itself, but not when it draws", async () => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13 }) })]);
  await user.click(bubbleOf("Sam"));
  await waitFor(() => expect(roundShown()).toContain("13"));
  // Drawing keeps it.
  await user.click(screen.getByRole("button", { name: "Pen" }));
  expect(document.querySelector(".live-frame")).toBeInTheDocument();
  // A tab of its own ends it, and the page stays there.
  await user.click(screen.getByRole("tab", { name: "Heatmap" }));
  await waitFor(() => expect(document.querySelector(".live-frame")).toBeNull());
  send(socket, { type: "spot", id: "sam", spot: spot({ round_number: 12, tab: "Replay" }) });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.getByRole("tab", { name: "Heatmap" })).toHaveAttribute("aria-selected", "true");
});

const clock = () => screen.getByRole("slider", { name: "Time in round" });

const heat = (side: "attacker" | "defender"): components["schemas"]["HeatChoice"] => ({
  team_id: "a", player_id: null, side, part: null, kind: "positions", rounds: null, other_games: [],
});
const heatSide = () => within(screen.getByRole("complementary", { name: "Heatmap filters" }));

it("goes back with the person followed to a filter they left while its heat map still loads here", async () => {
  let arrive = () => {};
  attackWait = new Promise<void>((resolve) => { arrive = resolve; });
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ tab: "Heatmap", heatmap: heat("defender") }) })]);
  await user.click(bubbleOf("Sam"));
  await waitFor(() => expect(heatSide().getByRole("button", { name: "Defense" })).toHaveAttribute("aria-pressed", "true"));
  send(socket, { type: "spot", id: "sam", spot: spot({ tab: "Heatmap", heatmap: heat("attacker") }) });
  await waitFor(() => expect(fetched.some((url) => url.includes("side=attacker"))).toBe(true));
  send(socket, { type: "spot", id: "sam", spot: spot({ tab: "Heatmap", heatmap: heat("defender") }) });
  arrive();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(heatSide().getByRole("button", { name: "Defense" })).toHaveAttribute("aria-pressed", "true");
  expect(document.querySelector(".live-frame")).toBeInTheDocument();
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot.heatmap).toMatchObject({ side: "defender" }));
});

it("ends take control at once when the person picks a side of their own, while its heat map still loads", async () => {
  attackWait = new Promise(() => {});
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ tab: "Heatmap", heatmap: heat("defender") }) })]);
  await user.click(bubbleOf("Sam"));
  await waitFor(() => expect(heatSide().getByRole("button", { name: "Defense" })).toHaveAttribute("aria-pressed", "true"));
  await new Promise((resolve) => setTimeout(resolve, 350));
  await user.click(heatSide().getByRole("button", { name: "Attack" }));
  await waitFor(() => expect(document.querySelector(".live-frame")).toBeNull());
  expect(socket.of("spot").at(-1)?.spot).toMatchObject({ following: null, heatmap: { side: "attacker" } });
});

it("shows the very moment of the person followed while both are paused, a small step back too", async () => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13, seconds: 30 }) })]);
  await user.click(bubbleOf("Sam"));
  await waitFor(() => expect(clock()).toHaveValue("30"));
  send(socket, { type: "spot", id: "sam", spot: spot({ round_number: 13, seconds: 29.85 }) });
  await waitFor(() => expect(clock()).toHaveValue("29.85"));
});

it("sends a small step of its own while paused, so the others show the same moment", async () => {
  openShared();
  const socket = await joined();
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot).toMatchObject({ seconds: 0, playing: false }));
  // Once what it sent as it opened has gone out.
  await new Promise((resolve) => setTimeout(resolve, 300));
  fireEvent.change(clock(), { target: { value: 0.15 } });
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot).toMatchObject({ seconds: 0.15, playing: false }));
});

it("ends take control when the page goes one second on by itself, and stays there", async () => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13, seconds: 30 }) })]);
  await user.click(bubbleOf("Sam"));
  await waitFor(() => expect(clock()).toHaveValue("30"));
  await new Promise((resolve) => setTimeout(resolve, 350));
  clock().focus();
  await user.keyboard("{ArrowRight}");
  await waitFor(() => expect(document.querySelector(".live-frame")).toBeNull());
  send(socket, { type: "spot", id: "sam", spot: spot({ round_number: 13, seconds: 40 }) });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(clock()).toHaveValue("31");
});

it("ends take control when the line is dragged back slowly, in steps too small to be a jump each", async () => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13, seconds: 30 }) })]);
  await user.click(bubbleOf("Sam"));
  await waitFor(() => expect(clock()).toHaveValue("30"));
  await new Promise((resolve) => setTimeout(resolve, 350));
  fireEvent.pointerDown(clock(), { button: 0 });
  for (let seconds = 29.8; seconds > 26.9; seconds -= .2) fireEvent.change(clock(), { target: { value: seconds.toFixed(1) } });
  fireEvent.pointerUp(window);
  await waitFor(() => expect(document.querySelector(".live-frame")).toBeNull());
  send(socket, { type: "spot", id: "sam", spot: spot({ round_number: 13, seconds: 40 }) });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(clock()).toHaveValue("27");
});

it("keeps take control when the page is hidden just after typing, and catches up when it is back", async () => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13, seconds: 30, playing: true }) })]);
  await user.click(bubbleOf("Sam"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument());
  const hidden = (on: boolean) => act(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: on });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: on ? "hidden" : "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  try {
    await user.keyboard("a");
    hidden(true);
    await waitFor(() => expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.querySelector(".live-frame")).toBeInTheDocument();
    hidden(false);
    await waitFor(() => expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument());
    expect(document.querySelector(".live-frame")).toBeInTheDocument();
    expect(socket.of("spot").at(-1)?.spot).toMatchObject({ following: "sam" });
  } finally {
    Reflect.deleteProperty(document, "hidden");
    Reflect.deleteProperty(document, "visibilityState");
  }
});

it("plays on with the person followed once their round loads after Try again", async () => {
  roundsBusy = true;
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13, seconds: 30, playing: true }) })]);
  await user.click(bubbleOf("Sam"));
  await screen.findByRole("button", { name: "Try again" });
  expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
  roundsBusy = false;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument());
  expect(document.querySelector(".live-frame")).toBeInTheDocument();
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot).toMatchObject({ round_number: 13, playing: true, following: "sam" }));
});

it("ends take control when another round is picked in place of one that didn't load", async () => {
  roundsBusy = true;
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13, seconds: 30, playing: true }) })]);
  await user.click(bubbleOf("Sam"));
  await screen.findByRole("button", { name: "Try again" });
  // Later than the moment in which a change still counts as the person followed's.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  roundsBusy = false;
  await user.click(screen.getByRole("button", { name: "Previous round" }));
  await waitFor(() => expect(document.querySelector(".live-frame")).not.toBeInTheDocument());
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot).toMatchObject({ round_number: 12 }));
});

it("says it is paused while its round loads, so those following wait with it", async () => {
  let arrive = () => {};
  roundsWait = new Promise<void>((resolve) => { arrive = resolve; });
  const user = openShared();
  const socket = await joined();
  await user.click(screen.getByRole("button", { name: "Play" }));
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(socket.of("spot").at(-1)?.spot).toMatchObject({ round_number: 12, seconds: 0, playing: false });
  arrive();
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot).toMatchObject({ round_number: 12, playing: true }));
});

it("opens, fills and closes the evaluation with the person followed, and lets you open your own meanwhile", async () => {
  const user = openShared();
  const socket = await joined([sam()]);
  const panel = () => document.querySelector(".review-evaluation-side");
  await user.click(bubbleOf("Sam"));
  expect(panel()).toBeNull();
  // Yours, to write in while you follow: take control goes on, and their next move doesn't close it.
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  expect(panel()).toBeInTheDocument();
  expect(document.querySelector(".live-frame")).toBeInTheDocument();
  send(socket, { type: "spot", id: "sam", spot: spot({ seconds: 40 }) });
  await waitFor(() => expect(screen.getByRole("slider", { name: "Time in round" })).toHaveValue("40"));
  expect(panel()).toBeInTheDocument();
  // Theirs changes, and this page's goes with it.
  send(socket, { type: "spot", id: "sam", spot: spot({ seconds: 40, evaluation: "full" }) });
  await waitFor(() => expect(panel()).toHaveAttribute("data-place", "full"));
  send(socket, { type: "spot", id: "sam", spot: spot({ seconds: 40 }) });
  await waitFor(() => expect(panel()).toBeNull());
  expect(document.querySelector(".live-frame")).toBeInTheDocument();
});

it("brings the map back into view when the evaluation of the person followed closes, as a phone has it below", async () => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ evaluation: "full" }) })]);
  const shown: Element[] = [];
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) { shown.push(this); });
  try {
    await user.click(bubbleOf("Sam"));
    await waitFor(() => expect(document.querySelector(".review-evaluation-side")).toHaveAttribute("data-place", "full"));
    shown.length = 0;
    send(socket, { type: "spot", id: "sam", spot: spot() });
    await waitFor(() => expect(shown).toContain(document.querySelector(".review-map")));
  } finally {
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  }
});

it.each([null, "ann"])("waits for Ask to close before showing the latest evaluation, with Sam following %s", async (following) => {
  const user = openShared();
  // With Ann, three people form a circle. Ann stays put and this page follows Sam.
  const people = [sam({ spot: spot({ following }) })];
  if (following) people.push(sam({ id: following, name: "Ann", spot: spot({ following: "me" }) }));
  const socket = await joined(people);
  await user.click(bubbleOf("Sam"));
  await user.click(screen.getByRole("tab", { name: /^Ask/ }));
  const field = await screen.findByRole("textbox", { name: "Ask a question" });
  await user.type(field, "Rotate?");
  for (const evaluation of ["open", "full"] as const) {
    send(socket, { type: "spot", id: "sam", spot: spot({ following, evaluation, round_number: 13 }) });
    expect(field).toBeVisible();
    expect(field).toHaveValue("Rotate?");
  }
  expect(roundShown()).toContain("13");
  await user.click(screen.getByRole("button", { name: "Ask little homie" }));
  expect(document.querySelector(".review-evaluation-side")).toHaveAttribute("data-place", "full");
  expect(document.querySelector(".live-frame")).toBeInTheDocument();
  send(socket, { type: "spot", id: "sam", spot: spot({ following, round_number: 13 }) });
  await pickRound(user, /^Round 12\b/);
  expect(document.querySelector(".live-frame")).toBeNull();
});

it("says which note of the evaluation someone is writing, and tells the others which one this page is in", async () => {
  const user = openShared();
  const socket = await joined([sam()]);
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  await user.click(await within(screen.getByRole("region", { name: "Evaluation" })).findByRole("button", { name: "Text" }));
  const note = await screen.findByPlaceholderText("Write something");
  const id = note.closest<HTMLElement>(".evaluation-block")!.dataset.id!;
  // The caret resting in a note says nothing. Typing does.
  await user.type(note, "x");
  await waitFor(() => expect(socket.of("typing").at(-1)?.block).toBe(id));
  const block = () => within(document.querySelector<HTMLElement>(".evaluation-block")!);
  expect(block().queryByRole("button", { name: /Sam/ })).toBeNull();
  send(socket, { type: "typing", id: "sam", block: id });
  expect(block().getByRole("button", { name: "Take control: Sam, Round 12" })).toBeInTheDocument();
  send(socket, { type: "typing", id: "sam", block: null });
  expect(block().queryByRole("button", { name: /Sam/ })).toBeNull();
  // Two fit beside a note; the rest are a number.
  for (const other of ["ann", "kim", "lee"]) {
    send(socket, { type: "person", person: sam({ id: other, name: other, typing: id }) });
  }
  expect(block().getAllByRole("button", { name: /^Take control/ })).toHaveLength(2);
  expect(block().getByLabelText("1 more")).toHaveTextContent("+1");
});

it("never loops when the person followed follows this page: both stay together", async () => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13, following: "me" }) })]);
  await user.click(bubbleOf("Sam"));
  // "me" comes before "sam", so this page stays where it is and Sam's follows it.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(roundShown()).toContain("12");
  for (let step = 0; step < 5; step++) {
    send(socket, { type: "spot", id: "sam", spot: spot({ round_number: step % 2 ? 12 : 13, following: "me" }) });
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(roundShown()).toContain("12");
  const spots = socket.of("spot").filter(({ spot: sent }) => sent.following === "sam");
  expect(new Set(spots.map(({ spot: sent }) => sent.round_number))).toEqual(new Set([12]));
});

it.each(["me", "zoe"])("ends take control on a round choice where this page stays in a circle, Sam following %s", async (following) => {
  const user = openShared();
  const people = [sam({ spot: spot({ round_number: 13, following }) })];
  if (following === "zoe") people.push(sam({ id: "zoe", name: "Zoe", spot: spot({ following: "me" }) }));
  const socket = await joined(people);
  await user.click(bubbleOf("Sam"));
  // "me" comes before "sam": this page stays, with the frame, and Sam's follows it.
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(document.querySelector(".live-frame")).toBeInTheDocument();
  await pickRound(user, /^Round 13\b/);
  await waitFor(() => expect(document.querySelector(".live-frame")).toBeNull());
  expect(bubbleOf("Sam")).toHaveAccessibleName(/^Take control: Sam/);
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot).toMatchObject({ round_number: 13, following: null }));
});

it("shows the owner's list as their other window changed it", async () => {
  const sharedWith = { id: "sam", email: "sam@example.test", name: "Sam", role: "edit" as const, joined: true };
  openShared({ ...room, role: "owner", members: [sharedWith] });
  const socket = await joined([], "owner");
  send(socket, { type: "members", members: [{ ...sharedWith, role: "view" }, { ...sharedWith, id: "lee", email: "lee@example.test", name: null, joined: false }] });
  await waitFor(() => expect(screen.getByTestId("members")).toHaveTextContent("Sam joined, lee@example.test invited"));
});

it.each([
  ["theirs says again where it is", spot({ round_number: 12 })],
  ["theirs starts following someone else there", spot({ round_number: 12, following: "kim" })],
])("ends take control when the page moves itself, also after %s", async (_, next) => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 12 }) }), sam({ id: "kim", name: "Kim" })]);
  await user.click(bubbleOf("Sam"));
  expect(document.querySelector(".live-frame")).toBeInTheDocument();
  // Nothing on this page moves for it, so nothing is drawn again before the person's own move.
  send(socket, { type: "spot", id: "sam", spot: next });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await pickRound(user, /^Round 13\b/);
  await waitFor(() => expect(document.querySelector(".live-frame")).toBeNull());
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot).toMatchObject({ round_number: 13, following: null }));
});

it("ends take control with a short notice when the person leaves", async () => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 13 }) })]);
  await user.click(bubbleOf("Sam"));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    send(socket, { type: "left", id: "sam" });
    expect(document.querySelector(".live-frame")).toBeNull();
    act(() => { vi.advanceTimersByTime(5_000); });
  } finally {
    vi.useRealTimers();
  }
  expect(document.querySelector(".live-notice")).toHaveTextContent("Sam left");
});

it("puts bubbles on the timeline at their moment and on their round in the list, and either takes control", async () => {
  const user = openShared();
  const socket = await joined([sam({ spot: spot({ round_number: 12, seconds: 45 }) }), sam({ id: "kim", name: "Kim", spot: spot({ round_number: 13 }) })]);
  const timeline = await screen.findByRole("group", { name: "People in this round" });
  expect(within(timeline).getAllByRole("button")).toHaveLength(1);
  expect(within(timeline).getByRole("button")).toHaveAccessibleName("Take control: Sam, Round 12");

  await user.click(screen.getByRole("button", { name: "Round 12, pick a round" }));
  const rounds = screen.getByRole("dialog", { name: "Rounds" });
  await user.click(within(rounds).getByRole("button", { name: "Take control: Kim, Round 13" }));
  await waitFor(() => expect(roundShown()).toContain("13"));
  void socket;
});

it("shows someone's drawing while they make it, only at the same place, and reads the drawings again when they save", async () => {
  openShared();
  const socket = await joined([sam()]);
  const drawing = { id: "sam-1", kind: "Arrow", colour: "White", size: "Medium", points: [{ x: 100, y: 100 }, { x: 300, y: 300 }], place: "Replay:12" };
  send(socket, { type: "sketch", id: "sam", drawing });
  await waitFor(() => expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(1));
  send(socket, { type: "sketch", id: "sam", drawing: null });
  // Let go, it stays until the saved one arrives.
  expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(1);
  savedDrawings = [drawing];
  const reads = fetched.filter((request) => request === `GET /api/work${gamePath}/drawings`).length;
  send(socket, { type: "work", kind: "drawings", etag: "\"1\"", by: "sam" });
  await waitFor(() => expect(fetched.filter((request) => request === `GET /api/work${gamePath}/drawings`).length).toBe(reads + 1));
  await new Promise((resolve) => setTimeout(resolve, 60));
  // One drawing: the saved one, never two.
  expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(1);

  // At another place it doesn't show.
  send(socket, { type: "sketch", id: "sam", drawing: { ...drawing, id: "sam-2", place: "Replay:13" } });
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(1);
});

it("reads the saved work again when the connection is back, so nothing saved meanwhile is missed", async () => {
  openShared();
  const socket = await joined([sam()]);
  const user = userEvent.setup();
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  const reads = (kind: string) => fetched.filter((request) => request === `GET /api/work${gamePath}/${kind}`).length;
  await within(screen.getByRole("region", { name: "Evaluation" })).findByRole("button", { name: "Text" });
  await new Promise((resolve) => setTimeout(resolve, 60));
  const before = { evaluation: reads("evaluation"), drawings: reads("drawings") };
  savedDrawings = [{ id: "sam-9", kind: "Arrow", colour: "White", size: "Medium", place: "Replay:12",
    points: [{ x: 100, y: 100 }, { x: 900, y: 900 }] }];
  act(() => socket.drop());
  await waitFor(() => expect(FakeSocket.last).not.toBe(socket), { timeout: 3_000 });
  send(FakeSocket.last!, { type: "welcome", you: "me", name: "Me", role: "edit", people: [sam()] });
  await waitFor(() => expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(1));
  expect(reads("drawings")).toBe(before.drawings + 1);
  await waitFor(() => expect(reads("evaluation")).toBe(before.evaluation + 1));
});

it("saves by itself what was drawn while the connection was down, once it is back", async () => {
  openShared();
  const socket = await joined([sam()]);
  const tools = within(await screen.findByRole("toolbar", { name: "Drawing tools" }));
  await waitFor(() => expect(tools.getByRole("button", { name: "Arrow" })).toBeEnabled());
  down = true;
  act(() => socket.drop());
  fireEvent.click(tools.getByRole("button", { name: "Arrow" }));
  const surface = screen.getByRole("group", { name: "Drawing area" });
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
  fireEvent.pointerDown(surface, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: 200, clientY: 200 });
  fireEvent.pointerUp(surface, { pointerId: 1, button: 0, clientX: 200, clientY: 200 });
  expect(await screen.findByText(/^Drawings not saved/)).toBeInTheDocument();
  expect(savedDrawings).toEqual([]);

  down = false;
  await waitFor(() => expect(FakeSocket.last).not.toBe(socket), { timeout: 3_000 });
  send(FakeSocket.last!, { type: "welcome", you: "me", name: "Me", role: "edit", people: [sam()] });
  await waitFor(() => expect(savedDrawings).toHaveLength(1));
  await waitFor(() => expect(screen.queryByText(/^Drawings not saved/)).toBeNull());
});

/** The map's drawing area, 400 by 400 on screen, with a tool chosen. */
async function drawingArea(tool: string) {
  const tools = within(await screen.findByRole("toolbar", { name: "Drawing tools" }));
  await waitFor(() => expect(tools.getByRole("button", { name: tool })).toBeEnabled());
  fireEvent.click(tools.getByRole("button", { name: tool }));
  const surface = screen.getByRole("group", { name: "Drawing area" });
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
  return { surface, tools };
}

function drag(surface: HTMLElement, from: [number, number], to: [number, number], { letGo = true } = {}) {
  fireEvent.pointerDown(surface, { pointerId: 1, button: 0, clientX: from[0], clientY: from[1] });
  for (let step = 1; step <= 8; step++) {
    fireEvent.pointerMove(surface, { pointerId: 1, clientX: from[0] + (to[0] - from[0]) * step / 8,
      clientY: from[1] + (to[1] - from[1]) * step / 8 });
  }
  if (letGo) fireEvent.pointerUp(surface, { pointerId: 1, button: 0, clientX: to[0], clientY: to[1] });
}

const puts = () => fetched.filter((request) => request === `PUT /api/work${gamePath}/drawings`).length;

it("saves what it could not save when someone else saves, while the connection stayed up", async () => {
  openShared();
  const socket = await joined([sam()]);
  const { surface } = await drawingArea("Arrow");
  down = true;
  drag(surface, [100, 100], [200, 200]);
  expect(await screen.findByText(/^Drawings not saved/)).toBeInTheDocument();

  down = false;
  const theirs = { id: "sam-1", kind: "Arrow", colour: "White", size: "Medium", place: "Replay:12",
    points: [{ x: 100, y: 900 }, { x: 900, y: 900 }] };
  savedDrawings = [theirs];
  send(socket, { type: "work", kind: "drawings", etag: "\"1\"", by: "sam" });
  await waitFor(() => expect(savedDrawings).toHaveLength(2));
  expect(savedDrawings).toContainEqual(theirs);
  await waitFor(() => expect(screen.queryByText(/^Drawings not saved/)).toBeNull());
  expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(2);
});

it("saves what it could not save as soon as the browser says the internet is back", async () => {
  openShared();
  await joined([sam()]);
  const { surface } = await drawingArea("Arrow");
  down = true;
  drag(surface, [100, 100], [200, 200]);
  expect(await screen.findByText(/^Drawings not saved/)).toBeInTheDocument();
  down = false;
  act(() => { window.dispatchEvent(new Event("online")); });
  await waitFor(() => expect(savedDrawings).toHaveLength(1));
  await waitFor(() => expect(screen.queryByText(/^Drawings not saved/)).toBeNull());
});

it("doesn't try again by itself a save the service refused for good", async () => {
  openShared();
  const socket = await joined([sam()]);
  const { surface } = await drawingArea("Arrow");
  refused = true;
  drag(surface, [100, 100], [200, 200]);
  expect(await screen.findByText(/Only people who can edit this game can save it/)).toBeInTheDocument();
  const tried = puts();
  act(() => { window.dispatchEvent(new Event("online")); });
  send(socket, { type: "work", kind: "drawings", etag: "\"0\"", by: "sam" });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(puts()).toBe(tried);
  expect(screen.getByText(/^Drawings not saved/)).toBeInTheDocument();
  // The coach can still try, and the game's drawings are left saved for the next check.
  refused = false;
  fireEvent.click(screen.getByRole("button", { name: "Try saving again" }));
  await waitFor(() => expect(screen.queryByText(/^Drawings not saved/)).toBeNull());
  expect(puts()).toBe(tried + 1);
});

it("erases a drawing someone is carrying where they carry it, and not where it was", async () => {
  openShared();
  const socket = await joined([sam()]);
  const { surface, tools } = await drawingArea("Arrow");
  // Where the arrow is carried to, in the map's own units: drawn there once and taken back.
  drag(surface, [60, 300], [340, 300]);
  await waitFor(() => expect(savedDrawings).toHaveLength(1));
  const away = savedDrawings[0].points;
  fireEvent.click(tools.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(savedDrawings).toHaveLength(0));
  drag(surface, [60, 100], [340, 100]);
  await waitFor(() => expect(savedDrawings).toHaveLength(1));
  const [arrow] = savedDrawings;

  // Sam holds it lower down, and hasn't let go.
  send(socket, { type: "sketch", id: "sam", drawing: { ...arrow, points: away } });
  fireEvent.click(tools.getByRole("button", { name: "Erase" }));
  const saves = puts();
  drag(surface, [200, 60], [200, 140]);
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(puts()).toBe(saves);
  expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(1);
  drag(surface, [200, 260], [200, 340]);
  await waitFor(() => expect(savedDrawings).toEqual([]));
  // Gone at once, and when Sam lets go it doesn't stay behind as a ghost.
  expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(0);
  send(socket, { type: "sketch", id: "sam", drawing: null });
  expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(0);
});

it("takes a drawing someone is carrying into a snapshot where it shows, not where it was saved", async () => {
  const user = openShared();
  const socket = await joined([sam()]);
  const { surface } = await drawingArea("Arrow");
  drag(surface, [60, 100], [340, 100]);
  await waitFor(() => expect(savedDrawings).toHaveLength(1));
  const [arrow] = savedDrawings;
  // Sam holds it lower down, and hasn't let go.
  const held = { ...arrow, points: arrow.points.map(({ x, y }) => ({ x, y: y + 300 })) };
  send(socket, { type: "sketch", id: "sam", drawing: held });
  const onMap = () => document.querySelector(".review-map-stage [data-drawing=Arrow]")?.getAttribute("points");
  await waitFor(() => expect(onMap()).toBeTruthy());
  await user.click(screen.getByRole("button", { name: "Take a snapshot" }));
  // A click on the map takes the whole map.
  const board = document.querySelector(".review-map .map-board")!;
  vi.spyOn(board, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
  const at = { pointerId: 1, button: 0, clientX: 200, clientY: 200 };
  fireEvent.pointerDown(board, at);
  fireEvent.pointerUp(document, at);
  fireEvent.click(board, at);
  const dialog = await screen.findByRole("dialog", { name: /^Map - / });
  await waitFor(() => expect(dialog.querySelector("[data-drawing=Arrow]")).toBeInTheDocument());
  const [start] = onMap()!.split(" ");
  expect(dialog.querySelector("[data-drawing=Arrow]")!.getAttribute("points")!.split(" ")[0]).toBe(start);
});

it("drops a drawing being carried once someone else erased it, and letting go brings nothing back", async () => {
  openShared();
  const socket = await joined([sam()]);
  const { surface, tools } = await drawingArea("Arrow");
  drag(surface, [60, 100], [340, 100]);
  await waitFor(() => expect(savedDrawings).toHaveLength(1));
  fireEvent.click(tools.getByRole("button", { name: "Move" }));
  await new Promise((resolve) => setTimeout(resolve, 30));
  const saves = puts();
  drag(surface, [200, 100], [200, 250], { letGo: false });
  // Sketches go out at most 15 times a second, so the last is the arrow lower down.
  const held = savedDrawings[0].points[0].y;
  await waitFor(() => {
    const y = (socket.of("sketch").at(-1)?.drawing as Drawn | null | undefined)?.points[0].y;
    expect(y !== undefined && y !== held).toBe(true);
  });

  // Sam erases it meanwhile.
  savedDrawings = [];
  send(socket, { type: "work", kind: "drawings", etag: "\"0\"", by: "sam" });
  await waitFor(() => expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(0));
  await waitFor(() => expect(socket.of("sketch").at(-1)?.drawing).toBeNull());
  fireEvent.pointerUp(surface, { pointerId: 1, button: 0, clientX: 200, clientY: 250 });
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(puts()).toBe(saves);
  expect(savedDrawings).toEqual([]);
  expect(document.querySelectorAll('[data-drawing="Arrow"]')).toHaveLength(0);
});

it("releases the shared pen stroke when a second finger starts a pinch", async () => {
  openShared();
  const socket = await joined();
  const { surface } = await drawingArea("Pen");
  drag(surface, [100, 100], [130, 140], { letGo: false });
  await waitFor(() => expect(socket.of("sketch").at(-1)?.drawing).toMatchObject({ kind: "Pen" }));
  fireEvent.touchStart(surface, { touches: [{ identifier: 1 }, { identifier: 2 }] });
  fireEvent.pointerUp(surface, { pointerId: 1, button: 0, clientX: 130, clientY: 140 });
  expect(document.querySelector('[data-drawing="Pen"]')).toBeNull();
  await waitFor(() => expect(socket.of("sketch").at(-1)?.drawing).toBeNull());
  expect(puts()).toBe(0);
});

it("sends this page's drawing while it is made, with its place", async () => {
  openShared();
  const socket = await joined([sam()]);
  const tools = within(await screen.findByRole("toolbar", { name: "Drawing tools" }));
  await waitFor(() => expect(tools.getByRole("button", { name: "Arrow" })).toBeEnabled());
  fireEvent.click(tools.getByRole("button", { name: "Arrow" }));
  const surface = screen.getByRole("group", { name: "Drawing area" });
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
  fireEvent.pointerDown(surface, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
  fireEvent.pointerMove(surface, { pointerId: 1, clientX: 200, clientY: 200 });
  await new Promise((resolve) => setTimeout(resolve, 100));
  fireEvent.pointerUp(surface, { pointerId: 1, button: 0, clientX: 200, clientY: 200 });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const sketches = socket.of("sketch");
  expect(sketches.at(0)?.drawing).toMatchObject({ kind: "Arrow", place: "Replay:12" });
  expect(sketches.at(-1)?.drawing).toBeNull();
  await waitFor(() => expect(savedDrawings).toMatchObject([{ kind: "Arrow", place: "Replay:12" }]));
});

it.each([["view", "edit"], ["edit", "view"]] as const)("uses the welcome role when access changed from %s to %s while opening", async (before, role) => {
  openShared({ ...room, role: before });
  await joined([], role);
  expect(Boolean(screen.queryByRole("toolbar", { name: "Drawing tools" }))).toBe(role === "edit");
  expect(Boolean(screen.queryByRole("button", { name: "Take a snapshot" }))).toBe(role === "edit");
});

it("takes the drawing tools and the camera away for someone who can only view, at once when their role changes", async () => {
  openShared();
  const socket = await joined([]);
  expect(await screen.findByRole("toolbar", { name: "Drawing tools" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Take a snapshot" })).toBeInTheDocument();
  send(socket, { type: "role", role: "view" });
  await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Drawing tools" })).toBeNull());
  expect(screen.queryByRole("button", { name: "Take a snapshot" })).toBeNull();
  // Little homie and everything to look at stay.
  expect(screen.getByRole("button", { name: "Ask little homie" })).toBeInTheDocument();
  expect(fetched.filter((request) => request.startsWith("PUT"))).toEqual([]);
});

it("puts a snapshot's note away for someone changed to Can view, and brings it back as it was with Can edit", async () => {
  const user = openShared();
  const socket = await joined([]);
  await user.click(await screen.findByRole("button", { name: "Take a snapshot" }));
  const board = document.querySelector(".review-map .map-board")!;
  vi.spyOn(board, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
  const at = { pointerId: 1, button: 0, clientX: 200, clientY: 200 };
  fireEvent.pointerDown(board, at);
  fireEvent.pointerUp(document, at);
  fireEvent.click(board, at);
  const dialog = await screen.findByRole("dialog", { name: /^Map - / });
  await user.type(within(dialog).getByRole("textbox", { name: "Note" }), "Hold B with two");

  send(socket, { type: "role", role: "view" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Map - / })).toBeNull());
  // The rest of the page is as for anyone who can only view: the evaluation and little homie can be opened.
  expect(screen.getByRole("button", { name: "Ask little homie" })).toBeInTheDocument();

  send(socket, { type: "role", role: "edit" });
  const back = await screen.findByRole("dialog", { name: /^Map - / });
  expect(within(back).getByRole("textbox", { name: "Note" })).toHaveValue("Hold B with two");
  expect(fetched.filter((request) => request.startsWith("PUT"))).toEqual([]);
  await user.click(within(back).getByRole("button", { name: "Cancel" }));
});

it("gives the note bar the keyboard back with Can edit, after Can view took it away while typing", async () => {
  const user = openShared();
  const socket = await joined([]);
  await user.click(await screen.findByRole("button", { name: "Write while you watch" }));
  const field = await screen.findByRole("textbox", { name: /^Note/ });
  await waitFor(() => expect(field).toHaveFocus());
  await user.keyboard("Draft words");

  send(socket, { type: "role", role: "view" });
  await waitFor(() => expect(field).not.toBeVisible());
  expect(document.getElementById("review-panel")).toHaveFocus();

  send(socket, { type: "role", role: "edit" });
  await waitFor(() => expect(field).toBeVisible());
  expect(field).toHaveFocus();
  expect(field).toHaveValue("Draft words");
});

it("keeps the way out of take control in the frame's corner once the top bar has scrolled away", async () => {
  const seen: { element: Element; told: IntersectionObserverCallback }[] = [];
  vi.stubGlobal("IntersectionObserver", class {
    constructor(readonly told: IntersectionObserverCallback) {}
    observe(element: Element) { seen.push({ element, told: this.told }); }
    disconnect() {}
  });
  const user = openShared();
  const socket = await joined([sam()]);
  await user.click(bubbleOf("Sam"));
  await waitFor(() => expect(document.querySelector(".live-frame")).toBeInTheDocument());
  expect(document.querySelector(".live-way-out")).toBeNull();

  const bar = seen.find(({ element }) => element.matches(".live-people"))!;
  const scrolled = (ratio: number) => act(() => bar.told([{ intersectionRatio: ratio } as IntersectionObserverEntry],
    {} as IntersectionObserver));
  scrolled(0);
  const wayOut = document.querySelector<HTMLElement>(".live-way-out")!;
  const stop = within(wayOut).getByRole("button", { name: "Stop taking control of Sam" });
  scrolled(1);
  expect(document.querySelector(".live-way-out")).toBeNull();
  scrolled(0);
  await user.click(within(document.querySelector<HTMLElement>(".live-way-out")!).getByRole("button"));
  expect(stop).not.toBeInTheDocument();
  expect(document.querySelector(".live-frame")).toBeNull();
  await waitFor(() => expect(socket.of("spot").at(-1)?.spot.following).toBeNull());
});

it("marks someone the owner invited as joined, by name, once they are here", async () => {
  const sharedWith = { id: "sam", email: "sam@example.test", name: null, role: "edit" as const, joined: false };
  openShared({ ...room, role: "owner", members: [sharedWith, { ...sharedWith, id: "lee", email: "lee@example.test" }] });
  const socket = await joined([], "owner");
  expect(screen.getByTestId("members")).toHaveTextContent("sam@example.test invited, lee@example.test invited");
  send(socket, { type: "person", person: sam() });
  await waitFor(() => expect(screen.getByTestId("members")).toHaveTextContent("Sam joined, lee@example.test invited"));
});

it("leaves the room for good when taken out of it", async () => {
  openShared();
  const socket = await joined([sam()]);
  expect(bubbleOf("Sam")).toBeInTheDocument();
  send(socket, { type: "closed" });
  await waitFor(() => expect(screen.getByTestId("people-slot")).toBeEmptyDOMElement());
});
