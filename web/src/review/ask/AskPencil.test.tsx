import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { useMapImage } from "../../map/useMapImage";
import { GameReview } from "../GameReview";
import { HIGHLIGHT_HINT } from "../snapshot/SnapshotPicker";
import { PENCIL_LABEL } from "./AskPencil";

// The map picture is loaded. jsdom loads no pictures, so the hook is replaced.
vi.mock(import("../../map/useMapImage"), () => ({ useMapImage: vi.fn() }));
vi.mock(import("../../map/floor"), async (importOriginal) => ({ ...await importOriginal(), readFloor: () => null }));

type AskRequest = components["schemas"]["AskRequest"];
type WorkDocument = components["schemas"]["WorkDocument"];

// Invented practice game on Ascent between two invented teams, with one round.
const gameId = inventedGame.id;
const path = `/games/${encodeURIComponent(gameId)}`;
const questionsPath = `/api/work${path}/questions`;
const side = (team_id: string, value: string) => ({ team_id, side: value, credits: null, loadout_value: null, missing: {} });
const detail: components["schemas"]["GameDetail"] = {
  game: {
    ...inventedGame,
    teams: [
      { id: "a", name: "North", rounds_won: 1, missing: {} },
      { id: "b", name: "South", rounds_won: 0, missing: {} },
    ],
  },
  rounds: [{
    number: 12,
    started_at: "2030-01-01T12:00:00Z",
    ended_at: "2030-01-01T12:01:30Z",
    winner_team_id: "a",
    end_reason: null,
    score_after: [{ team_id: "a", rounds_won: 1 }, { team_id: "b", rounds_won: 0 }],
    teams: [side("a", "attacker"), side("b", "defender")],
    missing: {},
  }],
  missing: {},
};

// Where things are on the screen. jsdom lays nothing out, so the parts the pencil measures are given a place.
const screenBoxes: [string, DOMRect][] = [
  [".map-board", new DOMRect(300, 100, 600, 600)],
  [".review-map", new DOMRect(280, 90, 700, 640)],
  [".review-body", new DOMRect(0, 80, 1440, 820)],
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const nothingSaved = () => Response.json({ detail: "No saved work here yet." }, { status: 404 });

/** A pretend local service with the invented game, keeping the saved questions in memory. */
function openReview() {
  const service = { questions: undefined as WorkDocument | undefined, asked: [] as AskRequest[] };
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    if (url === `/api${path}`) return Response.json(detail);
    if (url === questionsPath && options?.method === "PUT") {
      service.questions = JSON.parse(String(options.body)) as WorkDocument;
      return new Response(null, { status: 204 });
    }
    if (url === questionsPath) return service.questions ? Response.json(service.questions) : nothingSaved();
    if (url === `/api${path}/ask`) {
      service.asked.push(JSON.parse(String(options?.body)) as AskRequest);
      return Response.json({ status: "no_answer", message: "I couldn't find an answer in this game.", left_out: false });
    }
    if (url === "/api/work/my-team") return Response.json({ team_id: "a" });
    if (url === `/api/work${path}/drawings`) return nothingSaved();
    if (url.startsWith(`/api${path}/rounds/`)) {
      return Response.json({ game_id: gameId, round_number: 12, players: [], events: [], missing: {} });
    }
    throw new Error(`Unexpected URL: ${url}`);
  }));
  render(
    <MemoryRouter initialEntries={[`/library${path}`]}>
      <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
    </MemoryRouter>,
  );
  return { service, user: userEvent.setup() };
}

const pencil = () => screen.getByRole("button", { name: PENCIL_LABEL });
const composer = (place: string) => screen.getByRole("dialog", { name: `Ask about ${place}` });
const pointer = (clientX: number, clientY: number) => ({ pointerId: 1, button: 0, clientX, clientY });

/** Drags a box on the map, from and to points on the screen, as the mouse does. */
function dragOnMap(from: [number, number], to: [number, number]) {
  const board = document.querySelector(".review-map .map-board")!;
  fireEvent.pointerDown(board, pointer(...from));
  fireEvent.pointerMove(document, pointer((from[0] + to[0]) / 2, (from[1] + to[1]) / 2));
  fireEvent.pointerMove(document, pointer(...to));
  fireEvent.pointerUp(document, pointer(...to));
  fireEvent.click(board, pointer(...to));
}

/** Points at a part while picking, and clicks it, as the mouse does. */
function clickPart(element: Element) {
  fireEvent.pointerMove(element, pointer(1, 1));
  fireEvent.pointerDown(element, pointer(1, 1));
  fireEvent.pointerUp(element, pointer(1, 1));
  fireEvent.click(element, pointer(1, 1));
}

it("keeps the empty Ask panel to questions and suggestions", async () => {
  const { user } = openReview();
  await user.click(await screen.findByRole("button", { name: "Ask little homie" }));
  const panel = screen.getByRole("complementary", { name: "Ask little homie" });
  expect(within(panel).getByRole("textbox", { name: "Ask a question" })).toBeVisible();
  expect(await within(panel).findByRole("heading", { name: "Suggested" })).toBeVisible();
  expect(within(panel).queryByText(/pick a question, or highlight/i)).not.toBeInTheDocument();
});

it("highlights a box on the map and asks about it, with the highlight saved with the question", async () => {
  const { service, user } = openReview();
  await screen.findByRole("button", { name: "Ask little homie" });
  expect(pencil()).toHaveAttribute("aria-pressed", "false");
  await user.click(pencil());
  expect(pencil()).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText(HIGHLIGHT_HINT)).toBeVisible();
  expect(document.body).toHaveClass("is-highlighting");

  // A box over part of the map.
  dragOnMap([450, 300], [600, 450]);
  const box = await waitFor(() => screen.getByRole("dialog", { name: /^Ask about / }));
  expect(document.body).not.toHaveClass("is-highlighting");
  // The box is named after the part of the map in it.
  const name = document.getElementById(box.getAttribute("aria-labelledby")!)!.textContent!.replace(/^Ask about /, "");
  expect(name).not.toBe("Whole map");
  const field = within(box).getByRole("textbox", { name: "Your question" });
  await waitFor(() => expect(field).toHaveFocus());
  expect(field).toHaveAttribute("placeholder", `Ask a question about ${name}`);
  // The pencil and the camera step away while the box is open.
  expect(pencil()).toHaveAttribute("inert");
  expect(document.querySelector(".ask-highlight-box")).not.toBeNull();

  await user.type(field, "Where do they stand here?{Enter}");
  expect(screen.queryByRole("dialog", { name: /^Ask about / })).not.toBeInTheDocument();
  const panel = screen.getByRole("complementary", { name: "Ask little homie" });
  const ask = within(panel).getByRole("textbox", { name: "Ask a question" });
  await waitFor(() => expect(ask).toHaveFocus());
  expect(ask).toHaveAttribute("placeholder", `Ask about ${name}`);
  const card = panel.querySelector("figure.ask-highlight")!;
  expect(card).toHaveTextContent(`Highlighted${name}Replay: round 12, 0:00`);
  expect(within(panel).getByText("Where do they stand here?")).toBeVisible();
  // The box stays on the map while Ask is about it.
  expect(document.querySelector(".ask-highlight-box")).not.toBeNull();

  await waitFor(() => expect(service.questions?.content).toHaveLength(1));
  const [saved] = service.questions!.content as { text: string; highlight: { name: string; context: string; view: object } }[];
  expect(saved.text).toBe("Where do they stand here?");
  expect(saved.highlight).toMatchObject({
    name, context: "Replay: round 12, 0:00", view: { kind: "replay_map", round_number: 12, seconds: 0 },
  });
  expect((saved.highlight.view as { region: object | null }).region).not.toBeNull();
  // Little homie is told the places in the box and the view it was drawn on.
  expect(service.asked).toEqual([{
    question: "Where do they stand here?", team_id: "a", highlighted: expect.arrayContaining([name]), view: saved.highlight.view,
  }]);

  // New question lets go of the highlight.
  await user.click(within(panel).getByRole("button", { name: "New question" }));
  expect(panel.querySelector("figure.ask-highlight")).toBeNull();
  expect(ask).toHaveAttribute("placeholder", "Ask about this game");
  expect(document.querySelector(".ask-highlight-box")).toBeNull();
});

it("highlights the whole map from the keyboard and asks a suggested question", async () => {
  const { service, user } = openReview();
  await screen.findByRole("button", { name: "Ask little homie" });
  pencil().focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog", { name: "Highlight something to ask about" })).toHaveFocus();
  await user.keyboard("{Enter}");
  const box = await waitFor(() => composer("Whole map"));
  await waitFor(() => expect(within(box).getByRole("textbox", { name: "Your question" })).toHaveFocus());
  expect(within(box).getByRole("heading", { name: "Or pick one" })).toBeVisible();
  await user.click(within(box).getByRole("button", { name: "How do they hold A on defense?" }));
  await waitFor(() => expect(service.questions?.content).toHaveLength(1));
  expect(service.questions!.content).toEqual([expect.objectContaining({
    text: "How do they hold A on defense?",
    highlight: expect.objectContaining({ name: "Whole map", view: expect.objectContaining({ kind: "replay_map", region: null }) }),
  })]);
});

it("highlights a block on the right and asks about it", async () => {
  const { service, user } = openReview();
  await screen.findByRole("button", { name: "Ask little homie" });
  await user.click(pencil());
  const block = await waitFor(() => {
    const found = document.querySelector(".review-roster-team[data-snapshot-part]");
    expect(found).not.toBeNull();
    return found!;
  });
  const label = block.getAttribute("data-snapshot-label")!;
  clickPart(block);
  const box = await waitFor(() => composer(label));
  // The block picked keeps a solid outline while the box is open.
  expect(document.querySelector(".ask-picked")).not.toBeNull();
  await user.type(within(box).getByRole("textbox", { name: "Your question" }), "Who plays here?{Enter}");
  expect(document.querySelector(".ask-picked")).toBeNull();
  const panel = screen.getByRole("complementary", { name: "Ask little homie" });
  // A block is shown as it looked, under its name.
  expect(panel.querySelector("figure.ask-highlight .ask-highlight-quote")).not.toBeNull();
  await waitFor(() => expect(service.questions?.content).toHaveLength(1));
  expect(service.questions!.content).toEqual([expect.objectContaining({
    text: "Who plays here?", highlight: expect.objectContaining({ name: label, context: "Replay: round 12, 0:00" }),
  })]);
});

it("keeps a question being typed when Escape closes a pop-up over it, one at a time", async () => {
  const { user } = openReview();
  await screen.findByRole("button", { name: "Ask little homie" });
  await user.click(pencil());
  await user.keyboard("{Enter}");
  const field = within(await waitFor(() => composer("Whole map"))).getByRole("textbox", { name: "Your question" });
  await user.type(field, "Why B?");
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Settings" })).toHaveFocus());
  await user.tab();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Settings" })).not.toBeInTheDocument();
  expect(field).toBeInTheDocument();
  expect(field).toHaveValue("Why B?");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("cancels with Escape while picking and in the question box, and gives the focus back to the pencil", async () => {
  const { service, user } = openReview();
  await screen.findByRole("button", { name: "Ask little homie" });
  await user.click(pencil());
  await user.keyboard("{Escape}");
  expect(screen.queryByText(HIGHLIGHT_HINT)).not.toBeInTheDocument();
  expect(document.body).not.toHaveClass("is-highlighting");
  expect(pencil()).toHaveFocus();

  await user.click(pencil());
  await user.keyboard("{Enter}");
  const box = await waitFor(() => composer("Whole map"));
  await user.type(within(box).getByRole("textbox", { name: "Your question" }), "Not asked");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await waitFor(() => expect(pencil()).toHaveFocus());
  expect(document.querySelector(".ask-highlight-box")).toBeNull();
  expect(screen.queryByRole("complementary", { name: "Ask little homie" })).not.toBeInTheDocument();

  // The pencil stops picking too.
  await user.click(pencil());
  await user.click(pencil());
  expect(screen.queryByText(HIGHLIGHT_HINT)).not.toBeInTheDocument();
  expect(service.questions).toBeUndefined();
});
