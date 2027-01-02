import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { RoomContext } from "../../share/room";
import { GameReview } from "../GameReview";
import { ownCopy } from "../../api/client";
import { keepNoteDraft } from "../notebar/noteDrafts";
import { EvaluationPage } from "./EvaluationPage";
import { useEvaluation } from "./useEvaluation";
import { useEvaluationPlace } from "./evaluationPlace";

type EvaluationDocument = components["schemas"]["EvaluationDocument"];
type EvaluationBlock = components["schemas"]["EvaluationBlock"];

// An invented practice game between two invented teams, with one recorded round.
const detail = {
  game: {
    ...inventedGame,
    teams: [
      { id: "north", name: "North", rounds_won: 1, missing: {} },
      { id: "south", name: "South", rounds_won: 0, missing: {} },
    ],
  },
  rounds: [{
    number: 1,
    started_at: "2030-01-01T12:00:00Z",
    ended_at: "2030-01-01T12:01:30Z",
    winner_team_id: "north",
    end_reason: null,
    score_after: [{ team_id: "north", rounds_won: 1 }, { team_id: "south", rounds_won: 0 }],
    teams: ["north", "south"].map(team_id => ({
      team_id, side: team_id === "north" ? "attack" : "defense", credits: null, loadout_value: null, missing: {},
    })),
    missing: {},
  }],
  missing: {},
} satisfies components["schemas"]["GameDetail"];

const gamePath = `/games/${encodeURIComponent(inventedGame.id)}`;
const evaluationPath = `/api/work${gamePath}/evaluation`;
const nothingSaved = () => Response.json({ detail: "No saved work here yet." }, { status: 404 });

// Invented blocks of every kind, as the service would send them back.
const everyKind: EvaluationBlock[] = [
  { id: "b-heading", kind: "heading", text: "Invented heading" },
  { id: "b-text", kind: "text", text: "Invented body text." },
  {
    id: "b-snapshot", kind: "snapshot", title: "Invented snapshot", note: "Invented note.", note_by_little_homie: true,
    view: { kind: "duel", row_player_id: "p-north-1", col_player_id: "p-south-1", moment: null },
  },
  { id: "b-homie", kind: "little_homie", text: "Invented words from little homie." },
];

function savedEvaluation(blocks: EvaluationBlock[], status: EvaluationDocument["status"] = "In progress") {
  return {
    schema_version: 1,
    updated_at: "2030-01-02T12:00:00Z",
    content: { title: "Invented title", blocks },
    status,
  } satisfies EvaluationDocument;
}

afterEach(() => {
  cleanup();
  // An unfinished note is kept for its game while the page is open.
  keepNoteDraft(ownCopy(inventedGame.id), { text: "", started: null, sent: [] });
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

interface ServiceOptions {
  /** False for someone invited with Can view. */
  canEdit?: boolean;
  saved?: EvaluationDocument;
  /** The coach's saved team, north unless given. */
  myTeam?: string;
  load?: () => Response | Promise<Response>;
  save?: (document: EvaluationDocument) => Response | Promise<Response>;
  /** True for a save the service takes but whose answer is lost on the way back. */
  loseAnswer?: (document: EvaluationDocument) => boolean;
}

/** A pretend local service that keeps the evaluation in memory, and the review open on the invented game. */
function openReview({ saved, load, save, loseAnswer, canEdit = true, myTeam = "north" }: ServiceOptions = {}) {
  // Each save makes a new version, and a save made from an older version is refused, as by the local service.
  const service = {
    saved, version: 1, saves: [] as EvaluationDocument[], requests: [] as string[],
    /** Another tab saves this evaluation. */
    saveElsewhere(document: EvaluationDocument) {
      service.saved = document;
      service.version += 1;
    },
  };
  const tag = () => `"v${service.version}"`;
  vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
    service.requests.push(`${options?.method ?? "GET"} ${url}`);
    if (url === `/api${gamePath}`) return Response.json(detail);
    if (url === "/api/work/my-team") return Response.json({ team_id: myTeam });
    if (url === `/api/work${gamePath}/drawings`) return nothingSaved();
    if (url.startsWith(`/api${gamePath}/rounds/`)) {
      return Response.json({ game_id: inventedGame.id, round_number: 1, players: [], events: [], missing: {} });
    }
    if (url === evaluationPath && options?.method === "PUT") {
      const document = JSON.parse(String(options.body)) as EvaluationDocument;
      const headers = new Headers(options.headers);
      const ifMatch = headers.get("If-Match");
      const stale = ifMatch === null
        ? headers.get("If-None-Match") === "*" && service.saved !== undefined
        : ifMatch !== tag() || service.saved === undefined;
      if (stale) return Response.json({ detail: "The saved evaluation changed before this save." }, { status: 412 });
      service.saves.push(document);
      const reply = await (save?.(document) ?? new Response(null, { status: 204 }));
      if (reply.status !== 204) return reply;
      service.saveElsewhere(document);
      if (loseAnswer?.(document)) throw new TypeError("Failed to fetch");
      return new Response(null, { status: 204, headers: { ETag: tag() } });
    }
    if (url === evaluationPath) {
      const reply = load ? await load() : service.saved ? Response.json(service.saved) : nothingSaved();
      if (reply.ok) reply.headers.set("ETag", tag());
      return reply;
    }
    throw new Error(`Unexpected URL: ${url}`);
  }));
  render(
    <RoomContext value={{ room: null, canEdit, setRoom: () => {} }}>
      <MemoryRouter initialEntries={[`/library${gamePath}`]}>
        <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
      </MemoryRouter>
    </RoomContext>,
  );
  return { service, user: userEvent.setup() };
}

/** The evaluation, in the column beside the map once its tab is chosen. */
const evaluationPage = () => screen.getByRole("region", { name: "Evaluation" });

async function openEvaluation(options?: ServiceOptions) {
  const opened = openReview(options);
  await opened.user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  return { ...opened, page: evaluationPage() };
}

const blockTexts = () => screen.queryAllByRole("group", { name: /block \d+ of \d+/ })
  .map(block => (block.querySelector("[data-block-text]") as HTMLTextAreaElement).value);

const lastSave = (service: { saves: EvaluationDocument[] }) => service.saves.at(-1);

/**
 * Lays the blocks out one under the other, each as tall as `heights` gives it (60 pixels by default), from 100 pixels
 * down the window, moved up by what has been `scrolled`. The list is as tall as the window's other parts.
 */
function layOut(page: HTMLElement, { heights = {}, rest = 180, scrolled = () => 0 }: {
  heights?: Record<string, number>; rest?: number; scrolled?: () => number;
} = {}) {
  const ids = () => Array.from(page.querySelectorAll<HTMLElement>("[data-id]"), element => element.dataset.id!);
  const heightOf = (id: string) => heights[id] ?? 60;
  const topOf = (id: string) => ids().slice(0, ids().indexOf(id)).reduce((sum, other) => sum + heightOf(other), 0);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const id = this.dataset.id;
    return id && ids().includes(id) ? new DOMRect(0, 100 + topOf(id) - scrolled(), 640, heightOf(id))
      : new DOMRect(0, 100 - scrolled(), 640, rest);
  });
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.id ? topOf(this.dataset.id) : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.dataset.id ? heightOf(this.dataset.id) : rest;
  });
}

it("opens from its tab in the column beside the map, leaving the map as it was, and stays open on Esc", async () => {
  const { user, page } = await openEvaluation();
  expect(screen.getByRole("tab", { name: "Evaluation" })).toHaveAttribute("aria-selected", "true");
  // The map keeps the view it showed, the Replay with its round player. The round's details step aside for the page.
  expect(screen.getByRole("region", { name: "Replay map" })).toBeVisible();
  expect(screen.getByRole("region", { name: "Round player" })).toBeVisible();
  expect(screen.queryByRole("complementary", { name: "Round details" })).not.toBeInTheDocument();
  // The title shows the match until the coach writes one, as on the board.
  const title = await within(page).findByRole("textbox", { name: "Title" });
  expect(title).toHaveAttribute("placeholder", "North vs South - Ascent, 1 Jan 2030");
  expect(within(page).getByText("Nothing here yet")).toBeVisible();
  // A plain document: no count of blocks on top of it.
  expect(page).not.toHaveTextContent(/\d+ blocks?/);

  // It is a tab like the others, so Esc leaves it open.
  await user.click(title);
  await user.keyboard("{Escape}");
  expect(page).toBeInTheDocument();

  // Choosing a view closes it and shows that view, and its tab brings it back.
  await user.click(screen.getByRole("tab", { name: "Stats" }));
  expect(screen.queryByRole("region", { name: "Evaluation" })).not.toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Stats", selected: true })).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "Evaluation" }));
  expect(evaluationPage()).toBeVisible();
});

it("adds a heading and text, saves them in place and moves the state to Drafting on the first save", async () => {
  const { user, page, service } = await openEvaluation();
  await within(page).findByRole("textbox", { name: "Title" });
  // A new evaluation has no state yet.
  expect(within(page).queryByText("Drafting")).not.toBeInTheDocument();
  expect(within(page).getByText("Saves as you write")).toBeVisible();
  const adds = within(within(page).getByRole("group", { name: "Add to the evaluation" })).getAllByRole("button");
  expect(adds.map(button => button.textContent)).toEqual(["Heading", "Text", "Snapshot"]);

  await user.click(within(page).getByRole("button", { name: "Heading" }));
  const heading = within(page).getByRole("textbox", { name: "Heading" });
  expect(heading).toHaveFocus();
  expect(within(page).getByText("Drafting")).toBeVisible();
  await user.type(heading, "Invented plan");
  await user.click(within(page).getByRole("button", { name: "Text" }));
  await user.type(within(page).getByRole("textbox", { name: "Text" }), "Invented note");

  await waitFor(() => expect(lastSave(service)?.content.blocks).toEqual([
    { id: expect.any(String), kind: "heading", text: "Invented plan" },
    { id: expect.any(String), kind: "text", text: "Invented note" },
  ]));
  expect(service.saves[0].status).toBe("In progress");
  expect(service.saves.every(save => save.status === "In progress")).toBe(true);
  expect(lastSave(service)).toMatchObject({ schema_version: 1, content: { title: "" } });
  expect(await within(page).findByText("Saved")).toBeVisible();

  // Edits in place: a heading changed later is saved as it now reads.
  await user.clear(heading);
  await user.type(heading, "A better invented plan");
  await waitFor(() => expect(lastSave(service)?.content.blocks[0]).toMatchObject({ text: "A better invented plan" }));
  expect(lastSave(service)?.status).toBe("In progress");
});

it("adds a block between two blocks", async () => {
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 2)) });
  const second = await within(page).findByRole("group", { name: "Text, block 2 of 2" });
  await user.click(within(second).getByRole("button", { name: "Text before block 2" }));
  expect(blockTexts()).toEqual(["Invented heading", "", "Invented body text."]);
  expect(within(page).getByRole("group", { name: "Text, block 2 of 3" }).querySelector("textarea")).toHaveFocus();
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.kind))
    .toEqual(["heading", "text", "text"]));
});

it("moves a block with the arrow keys on its handle, keeping the focus there", async () => {
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 2)) });
  const first = await within(page).findByRole("group", { name: "Heading, block 1 of 2" });
  const grip = within(first).getByRole("button", { name: "Drag to reorder" });
  expect(grip).toHaveAccessibleDescription("Or press the up and down arrow keys.");
  grip.focus();
  await user.keyboard("{ArrowDown}");
  expect(blockTexts()).toEqual(["Invented body text.", "Invented heading"]);
  expect(grip).toHaveFocus();
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.kind)).toEqual(["text", "heading"]));
});

it("offers no Undo once the evaluation is locked in", async () => {
  const { user, page } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 2)) });
  const second = await within(page).findByRole("group", { name: "Text, block 2 of 2" });
  await user.click(within(second).getByRole("button", { name: "Remove" }));
  expect(within(page).getByRole("button", { name: "Undo" })).toBeVisible();
  await user.click(within(page).getByRole("button", { name: "Lock in" }));
  expect(within(page).queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  expect(blockTexts()).toEqual(["Invented heading"]);
});

it("adds blocks at the end, from where Alt and an arrow key move one between two others", async () => {
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 2)) });
  const first = await within(page).findByRole("group", { name: "Heading, block 1 of 2" });
  // Nothing to add before the first block.
  expect(within(first).queryByRole("button", { name: /before block/ })).not.toBeInTheDocument();
  await user.click(within(page).getByRole("button", { name: "Heading" }));
  const added = within(page).getByRole("group", { name: "Heading, block 3 of 3" }).querySelector("textarea")!;
  expect(added).toHaveFocus();
  await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
  expect(blockTexts()).toEqual(["Invented heading", "", "Invented body text."]);
  expect(added).toHaveFocus();
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.kind))
    .toEqual(["heading", "heading", "text"]));
});

it("offers Lock in once something is written, and never moves the state by itself once the coach has chosen one", async () => {
  const { user, page, service } = await openEvaluation();
  await within(page).findByRole("textbox", { name: "Title" });
  // Nothing written yet: nothing to lock in.
  expect(within(page).queryByRole("button", { name: "Lock in" })).not.toBeInTheDocument();
  await user.click(within(page).getByRole("button", { name: "Text" }));
  expect(within(page).getByText("Drafting")).toBeVisible();
  // An empty block is not something written.
  expect(within(page).queryByRole("button", { name: "Lock in" })).not.toBeInTheDocument();
  const text = within(page).getByRole("textbox", { name: "Text" });
  await user.type(text, "Invented");

  const lock = within(page).getByRole("button", { name: "Lock in" });
  await user.click(lock);
  await waitFor(() => expect(lastSave(service)?.status).toBe("Done"));
  expect(within(page).getByText("Locked in")).toBeVisible();
  // Locked in, the page is read only: nothing to add, move or remove.
  expect(text).toHaveAttribute("readonly");
  expect(within(page).queryByRole("group", { name: "Add to the evaluation" })).not.toBeInTheDocument();
  expect(within(page).queryByRole("button", { name: /^(Remove|Drag to reorder)$/ })).not.toBeInTheDocument();

  // Edit takes it back to drafting, the focus staying on the button, and typing keeps that state.
  const edit = within(page).getByRole("button", { name: "Edit" });
  expect(edit).toHaveFocus();
  await user.click(edit);
  await waitFor(() => expect(lastSave(service)?.status).toBe("In progress"));
  expect(within(page).getByText("Drafting")).toBeVisible();
  expect(within(page).getByRole("button", { name: "Lock in" })).toHaveFocus();
  await user.type(text, " text");
  await waitFor(() => expect(lastSave(service)?.content.blocks[0]).toMatchObject({ text: "Invented text" }));
  expect(lastSave(service)?.status).toBe("In progress");
});

it("keeps the saved status of an evaluation that exists when it is edited", async () => {
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 1), "Not started") });
  await user.type(await within(page).findByRole("textbox", { name: "Heading" }), "!");
  await waitFor(() => expect(lastSave(service)?.content.blocks[0]).toMatchObject({ text: "Invented heading!" }));
  expect(lastSave(service)?.status).toBe("Not started");
});

it("reorders with Alt and the arrow keys, keeping the focus and the cursor", async () => {
  const blocks = everyKind.slice(0, 2).concat({ id: "b-third", kind: "text", text: "Invented third." });
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(blocks) });
  await within(page).findByRole("group", { name: "Heading, block 1 of 3" });
  const heading = within(page).getByRole("textbox", { name: "Heading" }) as HTMLTextAreaElement;
  heading.focus();
  heading.setSelectionRange(3, 3);
  await user.keyboard("{Alt>}{ArrowDown}{ArrowDown}{/Alt}");
  expect(blockTexts()).toEqual(["Invented body text.", "Invented third.", "Invented heading"]);
  expect(heading).toHaveFocus();
  expect(heading.selectionStart).toBe(3);
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.id))
    .toEqual(["b-text", "b-third", "b-heading"]));
  // At the end it stays put.
  await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
  expect(blockTexts()).toEqual(["Invented body text.", "Invented third.", "Invented heading"]);

  await user.keyboard("{Alt>}{ArrowUp}{ArrowUp}{/Alt}");
  expect(blockTexts()).toEqual(["Invented heading", "Invented body text.", "Invented third."]);
  expect(heading).toHaveFocus();
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.id))
    .toEqual(["b-heading", "b-text", "b-third"]));
});

it("reorders by dragging a block by its handle", async () => {
  const blocks = everyKind.slice(0, 2).concat({ id: "b-third", kind: "text", text: "Invented third." });
  const { page, service } = await openEvaluation({ saved: savedEvaluation(blocks) });
  await within(page).findByRole("group", { name: "Heading, block 1 of 3" });
  layOut(page);

  const grip = within(within(page).getByRole("group", { name: "Heading, block 1 of 3" }))
    .getByRole("button", { name: "Drag to reorder" });
  fireEvent.pointerDown(grip, { button: 0, clientY: 130 });
  fireEvent.pointerMove(document, { clientY: 200 });
  const line = page.querySelector(".evaluation-drop") as HTMLElement;
  expect(line).toHaveClass("is-shown");
  fireEvent.pointerMove(document, { clientY: 262 });
  fireEvent.pointerUp(document, { clientY: 262 });

  expect(line).not.toHaveClass("is-shown");
  expect(blockTexts()).toEqual(["Invented body text.", "Invented third.", "Invented heading"]);
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.id))
    .toEqual(["b-text", "b-third", "b-heading"]));

  // Let go where it started, nothing moves and nothing is saved.
  const saves = service.saves.length;
  const handle = within(within(page).getByRole("group", { name: "Text, block 1 of 3" }))
    .getByRole("button", { name: "Drag to reorder" });
  fireEvent.pointerDown(handle, { button: 0, clientY: 130 });
  fireEvent.pointerMove(document, { clientY: 140 });
  fireEvent.pointerUp(document, { clientY: 140 });
  expect(blockTexts()).toEqual(["Invented body text.", "Invented third.", "Invented heading"]);
  expect(service.saves).toHaveLength(saves);
});

it("keeps the held block under the pointer and the line where it lands when a block above grows during a drag", async () => {
  const blocks = everyKind.slice(0, 2).concat({ id: "b-third", kind: "text", text: "Invented third." });
  const { page } = await openEvaluation({ saved: savedEvaluation(blocks) });
  await within(page).findByRole("group", { name: "Text, block 3 of 3" });
  const heights: Record<string, number> = {};
  layOut(page, { heights });
  const grip = within(within(page).getByRole("group", { name: "Text, block 3 of 3" }))
    .getByRole("button", { name: "Drag to reorder" });
  fireEvent.pointerDown(grip, { button: 0, clientY: 250 });
  fireEvent.pointerMove(document, { clientY: 190 });
  const line = page.querySelector(".evaluation-drop") as HTMLElement;
  expect(line.style.top).toBe(`${60 + 8}px`);
  // Someone else's words make the heading 60 pixels taller while the block is held.
  heights["b-heading"] = 120;
  fireEvent.pointerMove(document, { clientY: 192 });
  const held = page.querySelector<HTMLElement>(".is-dragging")!;
  // Picked up 120 pixels down the list, it is held 58 pixels higher, over the grown heading.
  expect(held.style.transform).toBe(`translateY(${120 - 58 - 180}px)`);
  expect(line.style.top).toBe(`${120 + 8}px`);
  fireEvent.pointerUp(document, { clientY: 192 });
  expect(blockTexts()).toEqual(["Invented heading", "Invented third.", "Invented body text."]);
});

it("removes a block with Undo, by mouse and by keyboard", async () => {
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 2)) });
  const heading = await within(page).findByRole("group", { name: "Heading, block 1 of 2" });

  await user.click(within(heading).getByRole("button", { name: "Remove" }));
  expect(blockTexts()).toEqual(["Invented body text."]);
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.id)).toEqual(["b-text"]));
  expect(within(page).getByText("Block removed")).toBeVisible();
  // The focus is on Undo, so one more key press puts the block back where it was.
  expect(within(page).getByRole("button", { name: "Undo" })).toHaveFocus();
  await user.click(within(page).getByRole("button", { name: "Undo" }));
  expect(blockTexts()).toEqual(["Invented heading", "Invented body text."]);
  expect(within(page).getByRole("textbox", { name: "Heading" })).toHaveFocus();
  expect(within(page).queryByText("Block removed")).not.toBeInTheDocument();
  await waitFor(() => expect(lastSave(service)?.content.blocks).toEqual(everyKind.slice(0, 2)));

  // By keyboard.
  const body = within(page).getByRole("group", { name: "Text, block 2 of 2" });
  within(body).getByRole("button", { name: "Remove" }).focus();
  await user.keyboard("{Enter}");
  expect(blockTexts()).toEqual(["Invented heading"]);
  expect(within(page).getByRole("button", { name: "Undo" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(blockTexts()).toEqual(["Invented heading", "Invented body text."]);
  await waitFor(() => expect(lastSave(service)?.content.blocks).toEqual(everyKind.slice(0, 2)));
});

it("stops offering Undo after a while unless the pointer or the keyboard is on it", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const { page } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 2)) });
    const heading = await within(page).findByRole("group", { name: "Heading, block 1 of 2" });
    fireEvent.click(within(heading).getByRole("button", { name: "Remove" }));
    const undo = within(page).getByRole("button", { name: "Undo" });
    expect(undo).toHaveFocus();
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(within(page).getByText("Block removed")).toBeVisible();
    act(() => undo.blur());
    await act(() => vi.advanceTimersByTimeAsync(4900));
    expect(within(page).getByText("Block removed")).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(within(page).queryByText("Block removed")).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it.each([true, false])("saves whether little homie wrote a snapshot's note (%s), and the page says so", async (byLittleHomie) => {
  const { user, service } = openReview();
  const { result } = renderHook(() => useEvaluation(inventedGame.id, true));
  await waitFor(() => expect(result.current.load.state).toBe("ready"));
  const view = { kind: "duels_table", moment: null } as const;
  await act(async () => {
    expect(await result.current.addSnapshot({
      view, title: "Invented snapshot", note: "Invented note.", note_by_little_homie: byLittleHomie,
    })).toEqual({ saved: true });
  });
  expect(lastSave(service)?.content.blocks).toMatchObject([{ kind: "snapshot", note_by_little_homie: byLittleHomie }]);

  await user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const block = await screen.findByRole("group", { name: "Snapshot, block 1 of 1" });
  expect(within(block).getByRole("textbox", { name: "Note" })).toHaveValue("Invented note.");
  expect(within(block).queryAllByText("Written by little homie")).toHaveLength(byLittleHomie ? 1 : 0);
});

it("keeps one snapshot, with the last note, when it is saved again after the answer to its save was lost", async () => {
  let lost = 0;
  const { service } = openReview({ loseAnswer: () => lost++ === 0 });
  const { result } = renderHook(() => useEvaluation(inventedGame.id, true));
  await waitFor(() => expect(result.current.load.state).toBe("ready"));
  const view = { kind: "duels_table", moment: null } as const;
  await act(async () => {
    expect(await result.current.addSnapshot({ view, title: "Invented snapshot", note: "Rush A" }))
      .toMatchObject({ saved: false, reason: "failed" });
  });
  await act(async () => {
    expect(await result.current.addSnapshot({ view, title: "Invented snapshot", note: "Hold B instead" }))
      .toEqual({ saved: true });
  });
  const one = [{ kind: "snapshot", title: "Invented snapshot", note: "Hold B instead" }];
  expect(service.saved?.content.blocks).toHaveLength(1);
  expect(service.saved?.content.blocks).toMatchObject(one);
  expect(result.current.evaluation.blocks).toHaveLength(1);
  expect(result.current.evaluation.blocks).toMatchObject(one);
});

it("shows snapshots and little homie's text that are saved, without offering to add them", async () => {
  const { page } = await openEvaluation({ saved: savedEvaluation(everyKind) });
  expect(await within(page).findByRole("textbox", { name: "Title" })).toHaveValue("Invented title");
  const snapshot = within(page).getByRole("group", { name: "Snapshot, block 3 of 4" });
  expect(within(snapshot).queryByRole("textbox", { name: "Snapshot title" })).not.toBeInTheDocument();
  // The title stands above the picture, as on the board, and becomes a text box only when it is clicked.
  expect(within(snapshot).getByText("Invented snapshot")).toBeVisible();
  expect(within(snapshot).getByRole("textbox", { name: "Note" })).toHaveValue("Invented note.");
  expect(within(snapshot).getByText("Written by little homie")).toBeVisible();
  const homie = within(page).getByRole("group", { name: "Little homie's text, block 4 of 4" });
  expect(within(homie).getByText("Written by little homie")).toBeVisible();
  expect(within(homie).getByRole("textbox", { name: "Little homie's text" })).toHaveValue("Invented words from little homie.");
  // Little homie's text comes from little homie, so it has no add button. Snapshot opens the camera.
  expect(within(page).queryByRole("button", { name: /little homie/i })).not.toBeInTheDocument();
  expect(within(page).getByRole("button", { name: "Snapshot" })).toBeVisible();
  expect(within(snapshot).getByRole("button", { name: "Open in review: Invented snapshot" })).toBeVisible();
  expect(within(page).getByText("Drafting")).toBeVisible();
});

it("does not start an empty evaluation when the saved one can't be read", async () => {
  let fail = true;
  const { user, page, service } = await openEvaluation({
    load: () => fail
      ? Response.json({ detail: "The saved work could not be read." }, { status: 503 })
      : Response.json(savedEvaluation(everyKind.slice(0, 1))),
  });
  const alert = await within(page).findByRole("alert");
  expect(alert).toHaveTextContent("Your evaluation didn't open");
  expect(alert).toHaveTextContent("The saved work could not be read.");
  expect(within(page).queryByRole("textbox")).not.toBeInTheDocument();
  expect(within(page).queryByRole("button", { name: /^(Lock in|Edit)$/ })).not.toBeInTheDocument();
  expect(within(page).queryByText("Drafting")).not.toBeInTheDocument();

  fail = false;
  await user.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await within(page).findByRole("textbox", { name: "Heading" })).toHaveValue("Invented heading");
  expect(service.saves).toHaveLength(0);
});

it("says when a save failed, keeps the change and saves it on Try again", async () => {
  let fail = true;
  const { user, page, service } = await openEvaluation({
    save: () => fail
      ? Response.json({ detail: "The saved work could not be written." }, { status: 503 })
      : new Response(null, { status: 204 }),
  });
  await user.click(await within(page).findByRole("button", { name: "Heading" }));
  const alert = await within(page).findByRole("alert");
  expect(alert).toHaveTextContent("Not saved. The saved work could not be written.");
  expect(blockTexts()).toEqual([""]);

  fail = false;
  await user.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await within(page).findByText("Saved")).toBeVisible();
  expect(service.saved?.content.blocks).toHaveLength(1);
});

it("saves by itself once the service can be reached again, when the browser says so or after a wait", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let away = true;
    const { user, page, service } = await openEvaluation({
      save: () => {
        if (away) throw new TypeError("Failed to fetch");
        return new Response(null, { status: 204 });
      },
    });
    const title = await within(page).findByRole("textbox", { name: "Title" });
    await user.type(title, "Retake B");
    expect(await within(page).findByRole("alert")).toHaveTextContent(/^Not saved/);

    away = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(service.saved?.content.title).toBe("Retake B"));
    expect(within(page).queryByRole("alert")).not.toBeInTheDocument();

    away = true;
    await user.type(title, " late");
    expect(await within(page).findByRole("alert")).toHaveTextContent(/^Not saved/);
    away = false;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => expect(service.saved?.content.title).toBe("Retake B late"));
    expect(within(page).queryByRole("alert")).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it("sends a save again by itself after a sign-in that had ended", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let signedIn = false;
    const { user, page, service } = await openEvaluation({
      save: () => signedIn ? new Response(null, { status: 204 })
        : Response.json({ detail: "Sign in to use Team Scouter." }, { status: 401 }),
    });
    await user.type(await within(page).findByRole("textbox", { name: "Title" }), "Retake B");
    expect(await within(page).findByRole("alert")).toHaveTextContent(/^Not saved/);
    signedIn = true;
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(service.saved?.content.title).toBe("Retake B");
    expect(within(page).queryByRole("alert")).not.toBeInTheDocument();
    // The frame that fits the text boxes again, before the real clock is back.
    await act(() => vi.advanceTimersByTimeAsync(100));
  } finally {
    vi.useRealTimers();
  }
});

it("sends a save the service refused for good again only when the coach asks", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let refuse = true;
    const { user, page, service } = await openEvaluation({
      save: () => refuse
        ? Response.json({ detail: "This version is invalid." }, { status: 400 })
        : new Response(null, { status: 204 }),
    });
    await user.type(await within(page).findByRole("textbox", { name: "Title" }), "Retake B");
    const alert = await within(page).findByRole("alert");
    expect(alert).toHaveTextContent(/^Not saved/);
    const sent = service.saves.length;

    refuse = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(service.saves).toHaveLength(sent);
    expect(alert).toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(service.saved?.content.title).toBe("Retake B"));
    expect(within(page).queryByRole("alert")).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it("sends a change made while a save was on its way once the service refuses that save, and not again", async () => {
  let answer: ((reply: Response) => void) | null = null;
  const { user, page, service } = await openEvaluation({
    save: () => new Promise(resolve => { answer = resolve; }),
  });
  const title = await within(page).findByRole("textbox", { name: "Title" });
  await user.type(title, "Mid hold while we wait");
  await waitFor(() => expect(answer).not.toBeNull());
  // Corrected while that save is on its way, then the service refuses it for good.
  await user.clear(title);
  await user.type(title, "Mid hold");
  const refuse = answer!;
  answer = null;
  act(() => refuse(Response.json({ detail: "This version is invalid." }, { status: 400 })));
  await waitFor(() => expect(answer).not.toBeNull());
  expect(lastSave(service)?.content.title).toBe("Mid hold");

  // Refused again: the same words are not sent again by themselves.
  act(() => answer!(Response.json({ detail: "This version is invalid." }, { status: 400 })));
  expect(await within(page).findByRole("alert")).toHaveTextContent(/^Not saved/);
  const sent = service.saves.length;
  await act(() => new Promise(resolve => setTimeout(resolve, 700)));
  expect(service.saves).toHaveLength(sent);
  // The next change is sent, and saved.
  answer = null;
  await user.type(title, ".");
  await waitFor(() => expect(answer).not.toBeNull());
  act(() => answer!(new Response(null, { status: 204 })));
  await waitFor(() => expect(service.saved?.content.title).toBe("Mid hold."));
});

it("sends saves one after another, the last change last", async () => {
  const held: (() => void)[] = [];
  const { user, page, service } = await openEvaluation({
    saved: savedEvaluation([]),
    save: () => new Promise(resolve => held.push(() => resolve(new Response(null, { status: 204 })))),
  });
  await user.click(await within(page).findByRole("button", { name: "Heading" }));
  await waitFor(() => expect(held).toHaveLength(1));
  await user.click(within(page).getByRole("button", { name: "Text" }));
  await user.click(within(page).getByRole("button", { name: "Lock in" }));
  expect(within(page).getByText("Saving...")).toBeVisible();
  // Nothing else is sent while the first save is on its way.
  expect(service.saves).toHaveLength(1);
  held[0]();
  await waitFor(() => expect(held).toHaveLength(2));
  expect(service.saves[1]).toMatchObject({ status: "Done", content: { blocks: [{ kind: "heading" }, { kind: "text" }] } });
  held[1]();
  expect(await within(page).findByText("Saved")).toBeVisible();
  expect(service.saves).toHaveLength(2);
});

it("is the same after the review is closed and opened again", async () => {
  const first = openReview();
  await first.user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  await first.user.click(await within(evaluationPage()).findByRole("button", { name: "Text" }));
  await first.user.type(within(evaluationPage()).getByRole("textbox", { name: "Text" }), "Invented words");
  // Leaving the review straight away still sends what was typed.
  cleanup();
  await waitFor(() => expect(first.service.saved?.content.blocks).toEqual([
    { id: expect.any(String), kind: "text", text: "Invented words" },
  ]));

  const again = openReview({ saved: first.service.saved });
  await again.user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  expect(await within(evaluationPage()).findByRole("textbox", { name: "Text" })).toHaveValue("Invented words");
  expect(within(evaluationPage()).getByText("Drafting")).toBeVisible();
});

it("keeps the evaluation in the tab on the hosted sample site and says so", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const { user, page, service } = await openEvaluation();
  await user.click(await within(page).findByRole("button", { name: "Heading" }));
  await user.type(within(page).getByRole("textbox", { name: "Heading" }), "Invented");
  expect(await within(page).findByText("Clears on reload")).toHaveClass("sr-only");
  expect(service.requests.filter(request => request.includes("/evaluation"))).toEqual([]);
});

it("keeps the match out of the saved evaluation unless the coach types it as the title", async () => {
  const { user, page, service } = await openEvaluation();
  await user.click(await within(page).findByRole("button", { name: "Heading" }));
  await waitFor(() => expect(lastSave(service)?.content).toEqual({
    title: "", blocks: [{ id: expect.any(String), kind: "heading", text: "" }],
  }));
  expect(JSON.stringify(service.saves)).not.toMatch(/North|South|Ascent|2030/);

  const title = within(page).getByRole("textbox", { name: "Title" });
  await user.clear(title);
  await user.type(title, "Invented review");
  await waitFor(() => expect(lastSave(service)?.content.title).toBe("Invented review"));
});

it("saves the coach's first Lock in as it is, so the evaluation opens locked in next time", async () => {
  const first = await openEvaluation();
  await first.user.type(await within(first.page).findByRole("textbox", { name: "Title" }), "Invented");
  // Locked in before the typing is saved, the first save is already locked in.
  await first.user.click(within(first.page).getByRole("button", { name: "Lock in" }));
  await waitFor(() => expect(lastSave(first.service)).toMatchObject({ status: "Done", content: { title: "Invented" } }));
  expect(first.service.saves.every(save => save.status === "Done")).toBe(true);
  cleanup();

  const again = await openEvaluation({ saved: first.service.saved });
  expect(await within(again.page).findByText("Locked in")).toBeVisible();
  expect(within(again.page).getByRole("textbox", { name: "Title" })).toHaveAttribute("readonly");
  expect(within(again.page).getByRole("button", { name: "Edit" })).toBeVisible();
  expect(within(again.page).queryByRole("button", { name: "Heading" })).not.toBeInTheDocument();
});

it("offers changes again that could not be saved after the coach left the review", async () => {
  let fail = true;
  const save = () => fail
    ? Response.json({ detail: "The saved work could not be written." }, { status: 503 })
    : new Response(null, { status: 204 });
  const first = openReview({ saved: savedEvaluation(everyKind.slice(1, 2)), save });
  await first.user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  await first.user.type(await within(evaluationPage()).findByRole("textbox", { name: "Text" }), " More invented words.");
  // Leaving the review straight away sends what was typed, and that save fails.
  cleanup();
  await waitFor(() => expect(first.service.saves).toHaveLength(1));
  expect(first.service.saved?.content.blocks[0]).toMatchObject({ text: "Invented body text." });

  const again = openReview({ saved: first.service.saved, save });
  await again.user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  const page = evaluationPage();
  expect(await within(page).findByRole("textbox", { name: "Text" })).toHaveValue("Invented body text. More invented words.");
  const alert = within(page).getByRole("alert");
  expect(alert).toHaveTextContent("Not saved. The saved work could not be written.");
  // The older saved evaluation was not read over the changes.
  expect(again.service.requests).not.toContain(`GET ${evaluationPath}`);

  fail = false;
  await again.user.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await within(page).findByText("Saved")).toBeVisible();
  expect(again.service.saved?.content.blocks[0]).toMatchObject({ text: "Invented body text. More invented words." });
});

it("says when a text is too long to save, and sends nothing until it is shortened", async () => {
  const { page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(1, 2)) });
  const body = await within(page).findByRole("textbox", { name: "Text" });
  const saves = service.saves.length;
  fireEvent.change(body, { target: { value: "x".repeat(20_001) } });

  expect(body).toHaveAccessibleDescription(
    "Too long to save: 1 character over the 20,000 a text can hold. Shorten it to save your evaluation.",
  );
  const alert = await within(page).findByRole("alert");
  expect(alert).toHaveTextContent("Not saved. A text is too long. Shorten the one marked below.");
  // Trying again would be refused in the same way, so it is not offered, and nothing is sent.
  expect(within(alert).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  await act(() => new Promise(resolve => setTimeout(resolve, 700)));
  expect(service.saves).toHaveLength(saves);
  expect(page).not.toHaveTextContent(/HTTP|422/);

  fireEvent.change(body, { target: { value: "x".repeat(20_000) } });
  expect(await within(page).findByText("Saved")).toBeVisible();
  expect(body).not.toHaveAccessibleDescription();
  expect(lastSave(service)?.content.blocks[0]).toMatchObject({ text: "x".repeat(20_000) });
});

it("says in plain words when the service refuses a save, without its code", async () => {
  let refuse = true;
  const { user, page, service } = await openEvaluation({
    save: () => refuse
      ? Response.json({ detail: [{ loc: ["body"], msg: "Invented refusal", type: "value_error" }] }, { status: 422 })
      : new Response(null, { status: 204 }),
  });
  await user.click(await within(page).findByRole("button", { name: "Heading" }));
  const alert = await within(page).findByRole("alert");
  expect(alert).toHaveTextContent(
    "Not saved. The local match service would not take this version. Your next change is tried again.",
  );
  expect(page).not.toHaveTextContent(/HTTP|422/);
  expect(within(alert).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();

  refuse = false;
  await user.type(within(page).getByRole("textbox", { name: "Heading" }), "Invented");
  expect(await within(page).findByText("Saved")).toBeVisible();
  expect(service.saved?.content.blocks[0]).toMatchObject({ kind: "heading", text: "Invented" });
});

it("says the evaluation is too big when the service has no room for it, and offers no try that can't work", async () => {
  let refuse = true;
  const { user, page } = await openEvaluation({
    save: () => refuse
      ? Response.json({ detail: "This is too big to keep on the sample site. Remove some drawings or snapshots." }, { status: 413 })
      : new Response(null, { status: 204 }),
  });
  await user.click(await within(page).findByRole("button", { name: "Heading" }));
  const alert = await within(page).findByRole("alert");
  expect(alert).toHaveTextContent(/^Not saved\. The evaluation is too big\. Shorten or remove something\.$/);
  expect(within(alert).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();

  refuse = false;
  await user.type(within(page).getByRole("textbox", { name: "Heading" }), "A");
  expect(await within(page).findByText("Saved")).toBeVisible();
});

it("stops adding blocks at the most an evaluation can hold, and says so", async () => {
  const full = Array.from({ length: 500 }, (_, index): EvaluationBlock => ({ id: `b-${index}`, kind: "text", text: "" }));
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(full) });
  expect(await within(page).findByText("Full: 500 blocks")).toBeVisible();
  const end = page.querySelector(".evaluation-end") as HTMLElement;
  const add = within(end).getByRole("button", { name: "Text" });
  expect(add).toHaveAttribute("aria-disabled", "true");
  await user.click(add);
  expect(within(page).getByRole("group", { name: "Text, block 500 of 500" })).toBeInTheDocument();
  expect(service.saves).toHaveLength(0);
}, 20_000);

it("keeps the warning before the page closes while a change is unsent, even after the coach left the review", async () => {
  const held: (() => void)[] = [];
  const first = openReview({
    save: () => new Promise(resolve => held.push(() => resolve(new Response(null, { status: 204 })))),
  });
  await first.user.click(await screen.findByRole("tab", { name: "Evaluation" }));
  await first.user.click(await within(evaluationPage()).findByRole("button", { name: "Text" }));
  await waitFor(() => expect(held).toHaveLength(1));
  await first.user.type(within(evaluationPage()).getByRole("textbox", { name: "Text" }), "Invented words");
  // Back to the Library while the first save is on its way and the typing waits behind it.
  cleanup();
  const leaving = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(leaving()).toBe(true);

  held[0]();
  await waitFor(() => expect(held).toHaveLength(2));
  expect(leaving()).toBe(true);
  held[1]();
  await waitFor(() => expect(first.service.saved?.content.blocks[0]).toMatchObject({ text: "Invented words" }));
  await waitFor(() => expect(leaving()).toBe(false));
});

it("keeps what another tab saved where this tab changed nothing", async () => {
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 1)) });
  const title = await within(page).findByRole("textbox", { name: "Title" });
  // Another tab adds a block.
  service.saveElsewhere(savedEvaluation(everyKind.slice(0, 2)));

  await user.type(title, " from tab two");
  await waitFor(() => expect(service.saved?.content.title).toBe("Invented title from tab two"));
  expect(service.saved?.content.blocks).toEqual(everyKind.slice(0, 2));
  // This tab now shows what the other one saved.
  expect(blockTexts()).toEqual(["Invented heading", "Invented body text."]);
  expect(within(page).queryByRole("alert")).not.toBeInTheDocument();
});

it("lets a state this tab chooses win over the other tab's, keeping the rest it saved", async () => {
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 1), "Done") });
  await within(page).findByText("Locked in");
  // Another tab unlocks it and changes the title; this tab, still showing it locked in, presses Edit and writes.
  service.saveElsewhere({ ...savedEvaluation(everyKind.slice(0, 1), "Done"), content: { title: "Invented title from tab one", blocks: everyKind.slice(0, 1) } });
  await user.click(within(page).getByRole("button", { name: "Edit" }));
  await waitFor(() => expect(service.saved?.status).toBe("In progress"));
  expect(service.saved?.content.title).toBe("Invented title from tab one");
});

it("holds a new evaluation's first block when another tab locked it in first", async () => {
  const { user, page, service } = await openEvaluation();
  await within(page).findByRole("textbox", { name: "Title" });
  service.saveElsewhere({ ...savedEvaluation([], "Done"), content: { title: "", blocks: [] } });

  await user.click(within(page).getByRole("button", { name: "Heading" }));
  const held = await within(page).findByRole("alert");
  expect(held).toHaveTextContent("Locked in elsewhere. Your changes are not saved.");
  expect(service.saved?.content.blocks).toHaveLength(0);
  expect(service.saved?.status).toBe("Done");
  expect(within(page).getByText("Locked in")).toBeVisible();
  await user.click(within(held).getByRole("button", { name: "Unlock and save" }));
  await waitFor(() => expect(service.saved?.content.blocks).toHaveLength(1));
  expect(service.saved?.status).toBe("In progress");
});

it("opens an evaluation over the block limit and sends nothing until it fits", async () => {
  const over = Array.from({ length: 501 }, (_, index): EvaluationBlock => ({ id: `b-${index}`, kind: "text", text: "" }));
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(over) });
  expect(await within(page).findByText("Over 500 blocks: remove 1 to save")).toBeVisible();
  await user.type(within(page).getByRole("textbox", { name: "Title" }), "!");
  const alert = await within(page).findByRole("alert");
  expect(alert).toHaveTextContent("Not saved. Over 500 blocks: remove 1 to save");
  await act(() => new Promise(resolve => setTimeout(resolve, 700)));
  expect(service.saves).toHaveLength(0);

  const last = within(page).getByRole("group", { name: "Text, block 501 of 501" });
  await user.click(within(last).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(lastSave(service)?.content.blocks).toHaveLength(500));
  expect(lastSave(service)?.content.title).toBe("Invented title!");
}, 30_000);

it("keeps the block limit when Undo would go over it, and says so", async () => {
  const full = Array.from({ length: 500 }, (_, index): EvaluationBlock => ({ id: `b-${index}`, kind: "text", text: "" }));
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(full) });
  const first = await within(page).findByRole("group", { name: "Text, block 1 of 500" });
  await user.click(within(first).getByRole("button", { name: "Remove" }));
  await user.click(within(page.querySelector(".evaluation-end") as HTMLElement).getByRole("button", { name: "Text" }));
  expect(within(page).getByRole("group", { name: "Text, block 500 of 500" })).toBeInTheDocument();

  const undo = within(page).getByRole("button", { name: "Undo" });
  expect(undo).toHaveAttribute("aria-disabled", "true");
  expect(within(page).getByText("Block removed")).toBeVisible();
  await user.click(undo);
  expect(within(page).queryByRole("group", { name: /of 501$/ })).not.toBeInTheDocument();
  await waitFor(() => expect(lastSave(service)?.content.blocks).toHaveLength(500));
  expect(service.saves.every(save => save.content.blocks.length <= 500)).toBe(true);
}, 30_000);

it("cancels a drag with Esc, and when the page closes during one", async () => {
  const blocks = everyKind.slice(0, 2).concat({ id: "b-third", kind: "text", text: "Invented third." });
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(blocks) });
  await within(page).findByRole("group", { name: "Heading, block 1 of 3" });
  layOut(page);
  const grip = () => within(within(page).getByRole("group", { name: "Heading, block 1 of 3" }))
    .getByRole("button", { name: "Drag to reorder" });
  const line = page.querySelector(".evaluation-drop") as HTMLElement;

  // Esc during a drag puts the block back and keeps the page open.
  fireEvent.pointerDown(grip(), { button: 0, clientY: 130 });
  fireEvent.pointerMove(document, { clientY: 262 });
  expect(line).toHaveClass("is-shown");
  await user.keyboard("{Escape}");
  expect(line).not.toHaveClass("is-shown");
  expect(page.querySelector(".is-dragging")).toBeNull();
  fireEvent.pointerUp(document, { clientY: 262 });
  expect(page).toBeInTheDocument();
  expect(blockTexts()).toEqual(["Invented heading", "Invented body text.", "Invented third."]);

  // Leaving the page for another tab during a drag cancels it too.
  fireEvent.pointerDown(grip(), { button: 0, clientY: 130 });
  fireEvent.pointerMove(document, { clientY: 262 });
  act(() => screen.getByRole("tab", { name: "Replay" }).focus());
  await user.keyboard("{Enter}");
  fireEvent.pointerUp(document, { clientY: 262 });
  expect(screen.queryByRole("region", { name: "Evaluation" })).not.toBeInTheDocument();
  await act(() => new Promise(resolve => setTimeout(resolve, 100)));
  expect(service.saves).toHaveLength(0);
});

it("fits each text box to its text again when the page gets narrower", async () => {
  const observed: { callback: ResizeObserverCallback; elements: Element[] }[] = [];
  vi.stubGlobal("ResizeObserver", class {
    entry: { callback: ResizeObserverCallback; elements: Element[] };
    constructor(callback: ResizeObserverCallback) {
      this.entry = { callback, elements: [] };
      observed.push(this.entry);
    }
    observe(element: Element) { this.entry.elements.push(element); }
    unobserve() {}
    disconnect() { this.entry.elements = []; }
  });
  const { page } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(1, 2)) });
  const body = await within(page).findByRole("textbox", { name: "Text" });
  const watcher = observed.find(entry => entry.elements.includes(body));
  expect(watcher).toBeDefined();

  // Narrower, the text wraps onto more lines.
  Object.defineProperty(body, "scrollHeight", { configurable: true, value: 96 });
  Object.defineProperty(body, "clientWidth", { configurable: true, value: 300 });
  act(() => watcher!.callback([{ target: body, contentRect: { width: 300 } } as unknown as ResizeObserverEntry],
    {} as ResizeObserver));
  // On the next frame, so the new height never changes the layout while it is being watched.
  await waitFor(() => expect(body.style.height).toBe("98px"));
});

describe("a snapshot's title", () => {
  async function openSnapshot() {
    const opened = await openEvaluation({ saved: savedEvaluation(everyKind) });
    const snapshot = await within(opened.page).findByRole("group", { name: "Snapshot, block 3 of 4" });
    return { ...opened, snapshot };
  }

  it("has no separate Edit title link and is edited where it stands, saving on Enter", async () => {
    const { user, service, snapshot } = await openSnapshot();
    expect(within(snapshot).queryByRole("button", { name: /^(Edit|Hide) title$/ })).not.toBeInTheDocument();
    await user.click(within(snapshot).getByRole("button", { name: "Edit title of Invented snapshot" }));
    const title = within(snapshot).getByRole("textbox", { name: "Title of Invented snapshot" });
    expect(title).toHaveFocus();
    expect(title).toHaveValue("Invented snapshot");
    await user.keyboard("{End} at B{Enter}");
    // The text box is gone and the title it holds is back, with the focus on it again.
    const back = within(snapshot).getByRole("button", { name: "Edit title of Invented snapshot at B" });
    expect(back).toHaveFocus();
    expect(back).toHaveTextContent("Invented snapshot at B");
    await waitFor(() => expect(lastSave(service)?.content.blocks[2]).toEqual({
      ...everyKind[2], title: "Invented snapshot at B",
    }));
    expect(within(snapshot).getByRole("textbox", { name: "Note" })).toHaveValue("Invented note.");
    expect(within(snapshot).getByRole("button", { name: "Open in review: Invented snapshot at B" })).toBeVisible();
  });

  it("warns before a reload with a draft, then clears the warning on Escape", async () => {
    const { user, snapshot } = await openSnapshot();
    const leave = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    await user.click(within(snapshot).getByRole("button", { name: /^Edit title/ }));
    expect(leave()).toBe(true);
    await user.keyboard("{End} revised");
    expect(leave()).toBe(false);
    await user.keyboard("{Escape}");
    expect(leave()).toBe(true);
  });

  it("keeps the title in edit mode until the footer click lands", async () => {
    const { user, snapshot } = await openSnapshot();
    await user.click(within(snapshot).getByRole("button", { name: /^Edit title/ }));
    const input = within(snapshot).getByRole("textbox", { name: /^Title of/ });
    await user.clear(input);
    const open = within(snapshot).getByRole("button", { name: /^Open in review/ });
    await user.pointer({ target: open, keys: "[MouseLeft>]" });
    expect(input).toHaveFocus();
    await user.pointer({ target: open, keys: "[/MouseLeft]" });
    expect(input).not.toBeInTheDocument();
  });

  it("keeps a second snapshot's Open button in place until release", async () => {
    const first = everyKind[2];
    if (first.kind !== "snapshot") throw new Error("Expected a snapshot");
    const { user, page } = await openEvaluation({ saved: savedEvaluation([
      { ...first, title: "A long title ".repeat(18) }, { ...first, id: "second", title: "Second" },
    ]) });
    await user.click(await within(page).findByRole("button", { name: /^Edit title of A long/ }));
    const input = within(page).getByRole("textbox", { name: /^Title of A long/ });
    await user.clear(input);
    const open = within(page).getByRole("button", { name: "Open in review: Second" });
    await user.pointer({ target: open, keys: "[MouseLeft>]" });
    expect(input).toHaveFocus();
    await user.pointer({ target: open, keys: "[/MouseLeft]" });
    await waitFor(() => expect(page).not.toBeInTheDocument());
  });

  it("repairs an oversized title when trimming the outside spaces is enough", async () => {
    const trimmed = "A".repeat(19_997) + "  B";
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation([{
      id: "legacy", kind: "snapshot", title: trimmed + " ", note: "", note_by_little_homie: false, view: null,
    }]) });
    await user.click(await within(page).findByRole("button", { name: /^Edit title of A/ }));
    expect(within(page).getByRole("textbox", { name: /^Title of A/ })).toHaveValue(trimmed);
    await user.keyboard("{Enter}");
    expect(within(page).getByRole("button", { name: /^Edit title of A/ })).not.toHaveAttribute("aria-invalid");
    await waitFor(() => expect(lastSave(service)?.content.blocks[0]).toMatchObject({ title: trimmed }));
  });

  it("lets a replacement character fit beside an emoji in a legacy title", async () => {
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation([{
      id: "legacy", kind: "snapshot", title: "A".repeat(20_000) + "🎯", note: "", note_by_little_homie: false, view: null,
    }]) });
    await user.click(await within(page).findByRole("button", { name: /^Edit title of A/ }));
    const input = within(page).getByRole<HTMLTextAreaElement>("textbox", { name: /^Title of A/ });
    input.setSelectionRange(0, 2);
    await user.keyboard("{Backspace}B");
    const expected = "B" + "A".repeat(19_998) + "🎯";
    expect(input.value.startsWith("B")).toBe(true);
    expect(input).toHaveValue(expected);
    expect(input).not.toHaveAttribute("aria-invalid");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(lastSave(service)?.content.blocks[0]).toMatchObject({ title: expected }));
  });

  it("keeps an over-limit paste intact so the coach can shorten it before saving", async () => {
    const { user, service, snapshot } = await openSnapshot();
    await user.click(within(snapshot).getByRole("button", { name: /^Edit title/ }));
    const input = within(snapshot).getByRole("textbox", { name: /^Title of/ });
    const fits = "A".repeat(19_999) + "🎯";
    await user.paste(fits + "B");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(/1 character over/);
    expect(input).toHaveValue(fits + "B");
    expect(service.saves).toHaveLength(0);
    await user.keyboard("{Backspace}{Enter}");
    await waitFor(() => expect(lastSave(service)?.content.blocks[2]).toMatchObject({ title: fits }));
  });

  it.each(["Enter", "Tab"])("keeps a long draft out of note saves after %s", async key => {
    const { user, service, snapshot } = await openSnapshot();
    await user.click(within(snapshot).getByRole("button", { name: /^Edit title/ }));
    const input = within(snapshot).getByRole("textbox", { name: /^Title of/ });
    const draft = "A".repeat(20_001);
    await user.paste(draft);
    if (key === "Tab") await user.tab();
    else await user.keyboard("{Enter}");
    expect(input).toBeInTheDocument();
    expect(input).toHaveValue(draft);
    expect(input).toHaveAccessibleDescription(/1 character over/);
    if (key === "Tab") expect(input).not.toHaveFocus();
    else expect(input).toHaveFocus();

    const note = within(snapshot).getByRole("textbox", { name: "Note" });
    await user.click(note);
    await user.keyboard("{End} Updated.");
    await waitFor(() => expect(lastSave(service)?.content.blocks[2]).toMatchObject({
      title: "Invented snapshot", note: "Invented note. Updated.",
    }));
    expect(input).toHaveValue(draft);
    await user.click(input);
    if (key === "Tab") {
      await user.keyboard("{Escape}");
      expect(within(snapshot).getByRole("button", { name: "Edit title of Invented snapshot" })).toBeVisible();
    } else {
      await user.clear(input);
      await user.keyboard("Fixed{Enter}");
      await waitFor(() => expect(lastSave(service)?.content.blocks[2]).toMatchObject({
        title: "Fixed", note: "Invented note. Updated.",
      }));
    }
  });

  it("lets Escape cancel an edit to an oversized legacy title without a picture", async () => {
    const title = "A".repeat(20_001);
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation([{
      id: "legacy", kind: "snapshot", title, note: "", note_by_little_homie: false, view: null,
    }]) });
    await user.click(await within(page).findByRole("button", { name: /^Edit title of A/ }));
    const input = within(page).getByRole("textbox", { name: /^Title of A/ });
    expect(input).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(input, { target: { value: "Shorter" } });
    await user.keyboard("{Escape}");
    expect(within(page).getByRole("button", { name: /^Edit title of A/ })).toHaveTextContent(title);
    expect(service.saves).toHaveLength(0);
  });

  it("edits a legacy title inline, preserves spacing on Tab and cancels on Escape", async () => {
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation([{
      id: "older", kind: "snapshot", title: "Two  spaces", note: "", note_by_little_homie: false, view: null,
    }]) });
    const edit = () => within(page).getByRole("button", { name: "Edit title of Two spaces" });
    await user.click(await within(page).findByRole("button", { name: /^Edit title/ }));
    await user.tab();
    await user.click(edit());
    expect(within(page).getByRole("textbox", { name: /^Title of/ })).toHaveValue("Two  spaces");
    await user.keyboard("different{Escape}");
    expect(edit()).toHaveFocus();
    expect(page).toBeVisible();
    expect(service.saves).toHaveLength(0);
  });

  it("opens from the keyboard", async () => {
    const { user, snapshot } = await openSnapshot();
    within(snapshot).getByRole("button", { name: "Edit title of Invented snapshot" }).focus();
    await user.keyboard("{Enter}");
    expect(within(snapshot).getByRole("textbox", { name: "Title of Invented snapshot" })).toHaveFocus();
  });

  it("saves when the focus leaves it", async () => {
    const { user, service, snapshot } = await openSnapshot();
    await user.click(within(snapshot).getByRole("button", { name: "Edit title of Invented snapshot" }));
    await user.keyboard("{End}!");
    await user.click(within(snapshot).getByRole("textbox", { name: "Note" }));
    expect(within(snapshot).getByRole("button", { name: "Edit title of Invented snapshot!" })).toBeVisible();
    await waitFor(() => expect(lastSave(service)?.content.blocks[2]).toEqual({ ...everyKind[2], title: "Invented snapshot!" }));
  });

  it("keeps the title it had on Esc, without closing the page", async () => {
    const { user, service, page, snapshot } = await openSnapshot();
    await user.click(within(snapshot).getByRole("button", { name: "Edit title of Invented snapshot" }));
    await user.keyboard("{End} nope{Escape}");
    expect(within(snapshot).getByRole("button", { name: "Edit title of Invented snapshot" })).toHaveFocus();
    expect(page).toBeVisible();
    await act(() => new Promise(resolve => setTimeout(resolve, 700)));
    expect(service.saves).toHaveLength(0);
  });

  it("goes back to the title it had when it is cleared", async () => {
    const { user, service, snapshot } = await openSnapshot();
    await user.click(within(snapshot).getByRole("button", { name: "Edit title of Invented snapshot" }));
    await user.clear(within(snapshot).getByRole("textbox", { name: "Title of Invented snapshot" }));
    await user.keyboard("{Enter}");
    expect(within(snapshot).getByRole("button", { name: "Edit title of Invented snapshot" })).toBeVisible();
    await act(() => new Promise(resolve => setTimeout(resolve, 700)));
    expect(service.saves).toHaveLength(0);
  });
});

it("shows the match in the title's place without making it text the coach saves", async () => {
  const { user, page, service } = await openEvaluation();
  const title = await within(page).findByRole("textbox", { name: "Title" });
  expect(title).toHaveValue("");
  expect(title).toHaveAttribute("placeholder", "North vs South - Ascent, 1 Jan 2030");
  expect(title).toHaveAttribute("data-match-shown");
  expect(title).toHaveAccessibleDescription("Shows the match until you type your own title.");
  // Passing through the title keeps it as it is and saves nothing.
  await user.click(title);
  await user.tab();
  expect(title).not.toHaveFocus();
  await act(() => new Promise(resolve => setTimeout(resolve, 700)));
  expect(service.saves).toHaveLength(0);

  // Typing at the end of the match shown gives a title of the coach's words alone.
  await user.click(title);
  await user.keyboard("{End} review");
  await waitFor(() => expect(lastSave(service)?.content.title).toBe(" review"));
  expect(title).not.toHaveAttribute("data-match-shown");
  expect(title).not.toHaveAccessibleDescription();

  // A title the coach clears stays clear, with the match quiet in its place.
  await user.clear(title);
  expect(title).toHaveValue("");
  expect(title).toHaveAttribute("placeholder", "North vs South - Ascent, 1 Jan 2030");
  expect(title).not.toHaveAttribute("data-match-shown");
  await waitFor(() => expect(lastSave(service)?.content.title).toBe(""));
  await user.type(title, "My own title");
  await waitFor(() => expect(lastSave(service)?.content.title).toBe("My own title"));
  expect(title).toHaveValue("My own title");
  expect(JSON.stringify(service.saves)).not.toMatch(/North|South|Ascent|2030/);
});

it("keeps both teams out of the public link when the coach's team did not play the game (D-042)", async () => {
  const { user, page } = await openEvaluation({
    myTeam: "invented-third-team",
    saved: savedEvaluation([
      { id: "b-north", kind: "text", text: "North rotate late" },
      { id: "b-south", kind: "text", text: "South hold B" },
      { id: "b-plain", kind: "text", text: "Stack A on eco" },
    ]),
  });
  await within(page).findByDisplayValue("Stack A on eco");
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await user.click(within(page).getByRole("button", { name: "Copy link" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const shared = decodeURIComponent(new URL(writeText.mock.calls[0][0]).hash);
  expect(shared).toContain("Stack A on eco");
  expect(shared).not.toMatch(/North|South/);
  expect(within(page).getByText(/2 notes left out/)).toBeVisible();
});

it("copies a public link with the coach's own title and never puts the match in it", async () => {
  const { user, page } = await openEvaluation();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const copy = () => user.click(within(page).getByRole("button", { name: "Copy link" }));
  const notice = () => within(page).getAllByRole("status").find(element => element.classList.contains("evaluation-notice"))!;
  // No Save, no menu and no words while all is well.
  expect(within(page).queryByRole("button", { name: /Save|More|Share/ })).not.toBeInTheDocument();

  // The title the page shows is the match, which stays here: there is nothing to share yet.
  await copy();
  expect(notice()).toHaveTextContent("Nothing to share yet");
  expect(writeText).not.toHaveBeenCalled();

  // A title the coach writes, even after the match shown, is theirs and heads the link.
  const title = await within(page).findByRole("textbox", { name: "Title" });
  await user.click(title);
  await user.keyboard("{End} review");
  await copy();
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  expect(notice()).toHaveTextContent("Link copied");
  const shared = decodeURIComponent(new URL(writeText.mock.calls[0][0]).hash);
  expect(shared).toContain("review");
  expect(shared).not.toMatch(/North|South|Ascent|2030/);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  // A title that names the match is left out.
  await user.clear(title);
  await user.type(title, "Recap vs South");
  await copy();
  expect(notice()).toHaveTextContent("Nothing to share: it all names the match");
  expect(writeText).toHaveBeenCalledTimes(1);
});

it.each(["Heading", "Text"])("puts a %s immediately after a picture with no caption field", async name => {
  const snapshot = everyKind[2];
  if (snapshot.kind !== "snapshot") throw new Error("Expected an invented snapshot");
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation([{ ...snapshot, note: "", note_by_little_homie: false }]) });
  const block = await within(page).findByRole("group", { name: "Snapshot, block 1 of 1" });
  expect(within(block).queryByRole("textbox")).not.toBeInTheDocument();
  await user.click(within(page).getByRole("button", { name }));
  expect(within(page).getByRole("textbox", { name })).toHaveFocus();
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(b => b.kind))
    .toEqual(["snapshot", name === "Heading" ? "heading" : "text"]));
});

it("adds a note to a snapshot saved without one, and again after the coach clears it", async () => {
  const snapshot = everyKind[2];
  if (snapshot.kind !== "snapshot") throw new Error("Expected an invented snapshot");
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation([{ ...snapshot, note: "", note_by_little_homie: false }]) });
  const block = await within(page).findByRole("group", { name: "Snapshot, block 1 of 1" });
  expect(within(block).queryByRole("textbox", { name: "Note" })).not.toBeInTheDocument();
  await user.click(within(block).getByRole("button", { name: "Add note" }));
  const note = within(block).getByRole("textbox", { name: "Note" });
  expect(note).toHaveFocus();
  expect(within(block).queryByRole("button", { name: "Add note" })).not.toBeInTheDocument();
  await user.type(note, "Invented note");
  await waitFor(() => expect(lastSave(service)?.content.blocks[0]).toMatchObject({ note: "Invented note" }));

  // Cleared and left, the box goes away, and Add note brings it back.
  await user.clear(note);
  await user.tab();
  await waitFor(() => expect(within(block).queryByRole("textbox", { name: "Note" })).not.toBeInTheDocument());
  await user.click(within(block).getByRole("button", { name: "Add note" }));
  expect(within(block).getByRole("textbox", { name: "Note" })).toHaveFocus();
});

describe("two tabs or two people at once", () => {
  it("saves none of this page's changes once another tab has locked it in, until Unlock and save", async () => {
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 1)) });
    const title = await within(page).findByRole("textbox", { name: "Title" });
    // Another tab locks the evaluation in and adds a block.
    service.saveElsewhere(savedEvaluation(everyKind.slice(0, 2), "Done"));

    await user.type(title, " from tab two");
    const held = await within(page).findByRole("alert");
    expect(held).toHaveTextContent("Locked in elsewhere. Your changes are not saved.");
    // One way on: Unlock and save, and no Edit beside it doing the same.
    expect(within(page).getAllByRole("button", { name: /Unlock and save|^Edit$/ })).toEqual([
      within(held).getByRole("button", { name: "Unlock and save" }),
    ]);
    // The saved evaluation stays as the other tab locked it.
    expect(service.saved?.status).toBe("Done");
    expect(service.saved?.content.title).toBe("Invented title");
    // This page keeps what was typed, and shows the other tab's block.
    expect(title).toHaveValue("Invented title from tab two");
    expect(blockTexts()).toEqual(["Invented heading", "Invented body text."]);
    await act(() => new Promise(resolve => setTimeout(resolve, 700)));
    expect(service.saved?.content.title).toBe("Invented title");

    await user.click(within(held).getByRole("button", { name: "Unlock and save" }));
    await waitFor(() => expect(service.saved?.content.title).toBe("Invented title from tab two"));
    expect(service.saved?.status).toBe("In progress");
    expect(service.saved?.content.blocks).toEqual(everyKind.slice(0, 2));
  });

  it("keeps a block removed here removed when the other tab only edited a different block", async () => {
    const blocks = everyKind.slice(0, 2);
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation(blocks) });
    const heading = await within(page).findByRole("group", { name: "Heading, block 1 of 2" });
    service.saveElsewhere(savedEvaluation([blocks[0], { id: "b-text", kind: "text", text: "Edited in tab two." }]));

    await user.click(within(heading).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(service.saved?.content.blocks).toEqual([
      { id: "b-text", kind: "text", text: "Edited in tab two." },
    ]));
    expect(blockTexts()).toEqual(["Edited in tab two."]);
  });

  it("offers no Undo for a block that came back because the other person wrote in it, and moves no focus later", async () => {
    const blocks = everyKind.slice(0, 2);
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation(blocks) });
    const text = await within(page).findByRole("group", { name: "Text, block 2 of 2" });
    service.saveElsewhere(savedEvaluation([blocks[0], { id: "b-text", kind: "text", text: "Invented body text, and more." }]));

    await user.click(within(text).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(blockTexts()).toEqual(["Invented heading", "Invented body text, and more."]));
    expect(within(page).queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();

    // What is typed next stays where it is typed.
    const heading = within(page).getAllByRole("textbox").find(box => (box as HTMLTextAreaElement).value === "Invented heading")!;
    await user.click(heading);
    await user.keyboard("{End} plan B");
    expect(blockTexts()).toEqual(["Invented heading plan B", "Invented body text, and more."]);
    expect(heading).toHaveFocus();
  });
});

describe("a block held while the other person changes the evaluation", () => {
  const four: EvaluationBlock[] = [
    { id: "b-one", kind: "text", text: "Invented one." },
    { id: "b-two", kind: "text", text: "Invented two." },
    { id: "b-three", kind: "text", text: "Invented three." },
    { id: "b-four", kind: "text", text: "Invented four." },
  ];

  /** Holds "Invented two." over the third block, as if dragged there by its handle. */
  async function holdSecond(service: { saved?: EvaluationDocument }, page: HTMLElement) {
    await within(page).findByRole("group", { name: "Text, block 2 of 4" });
    layOut(page, { rest: 240 });
    const grip = within(within(page).getByRole("group", { name: "Text, block 2 of 4" }))
      .getByRole("button", { name: "Drag to reorder" });
    fireEvent.pointerDown(grip, { button: 0, clientY: 190 });
    fireEvent.pointerMove(document, { clientY: 262 });
    expect(page.querySelector(".evaluation-drop")).toHaveClass("is-shown");
    return service;
  }

  /** The other person's save arrives, as when the page reads the evaluation again. */
  async function theirSave(service: { saveElsewhere: (document: EvaluationDocument) => void }, document: EvaluationDocument) {
    service.saveElsewhere(document);
    await act(async () => { document_().dispatchEvent(new Event("visibilitychange")); });
  }
  const document_ = () => document;

  it("goes back where it was when the other person locks it in, and nothing moves on release", async () => {
    const { page, service } = await openEvaluation({ saved: savedEvaluation(four) });
    await holdSecond(service, page);
    await theirSave(service, savedEvaluation(four, "Done"));
    await within(page).findByRole("button", { name: "Edit" });
    expect(page.querySelector(".is-dragging")).toBeNull();
    expect(page.querySelector(".evaluation-drop")).not.toHaveClass("is-shown");

    const saves = service.saves.length;
    fireEvent.pointerUp(document, { clientY: 262 });
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(blockTexts()).toEqual(["Invented one.", "Invented two.", "Invented three.", "Invented four."]);
    expect(service.saves).toHaveLength(saves);
    expect(service.saved?.status).toBe("Done");
    expect(within(page).getByText("Locked in")).toBeVisible();
  });

  it("goes back where it was when the other person removes a block, and no other block is moved", async () => {
    const { page, service } = await openEvaluation({ saved: savedEvaluation(four) });
    await holdSecond(service, page);
    await theirSave(service, savedEvaluation(four.slice(1)));
    await waitFor(() => expect(blockTexts()).toEqual(["Invented two.", "Invented three.", "Invented four."]));
    expect(page.querySelector(".is-dragging")).toBeNull();

    const saves = service.saves.length;
    fireEvent.pointerUp(document, { clientY: 262 });
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(blockTexts()).toEqual(["Invented two.", "Invented three.", "Invented four."]);
    expect(service.saves).toHaveLength(saves);
  });

  it("is moved by the keyboard next to the block shown beside it", async () => {
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation(four) });
    const grip = within(await within(page).findByRole("group", { name: "Text, block 2 of 4" }))
      .getByRole("button", { name: "Drag to reorder" });
    grip.focus();
    await user.keyboard("{ArrowDown}");
    expect(blockTexts()).toEqual(["Invented one.", "Invented three.", "Invented two.", "Invented four."]);
    await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.id))
      .toEqual(["b-one", "b-three", "b-two", "b-four"]));
  });

  it("puts a removed block back after the block it followed, when the other person added one before it", async () => {
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation(four.slice(0, 3)) });
    const two = await within(page).findByRole("group", { name: "Text, block 2 of 3" });
    await user.click(within(two).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(service.saved?.content.blocks.map(block => block.id)).toEqual(["b-one", "b-three"]));
    const added: EvaluationBlock = { id: "b-new", kind: "text", text: "Invented new." };
    await theirSave(service, savedEvaluation([added, four[0], four[2]]));
    await waitFor(() => expect(blockTexts()).toEqual(["Invented new.", "Invented one.", "Invented three."]));

    await user.click(within(page).getByRole("button", { name: "Undo" }));
    expect(blockTexts()).toEqual(["Invented new.", "Invented one.", "Invented two.", "Invented three."]);
    await waitFor(() => expect(service.saved?.content.blocks.map(block => block.id))
      .toEqual(["b-new", "b-one", "b-two", "b-three"]));
  });
});

it("drops a dragged block where the line shows after the page scrolls during the drag", async () => {
  const blocks = everyKind.slice(0, 2).concat({ id: "b-third", kind: "text", text: "Invented third." });
  const { page } = await openEvaluation({ saved: savedEvaluation(blocks) });
  await within(page).findByRole("group", { name: "Heading, block 1 of 3" });
  let scrolled = 0;
  layOut(page, { scrolled: () => scrolled });

  const grip = within(within(page).getByRole("group", { name: "Heading, block 1 of 3" }))
    .getByRole("button", { name: "Drag to reorder" });
  fireEvent.pointerDown(grip, { button: 0, clientY: 130 });
  fireEvent.pointerMove(document, { clientY: 140 });
  // The panel scrolls 120 pixels under the pointer, which now points at the last block.
  scrolled = 120;
  fireEvent.scroll(page.closest(".review-evaluation-side") ?? page);
  const line = page.querySelector(".evaluation-drop") as HTMLElement;
  expect(line).toHaveClass("is-shown");
  // The line is drawn under the last block, in the list's own coordinates.
  expect(line.style.top).toBe(`${180 - 60 + 8}px`);
  fireEvent.pointerUp(document, { clientY: 140 });
  expect(blockTexts()).toEqual(["Invented body text.", "Invented third.", "Invented heading"]);
});

describe("full page", () => {
  it("fills the review and comes back with the same button or Esc, keeping the focus and the map", async () => {
    const { user, page } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 2)) });
    const button = await within(page).findByRole("button", { name: "Full page" });
    const panel = page.closest(".review-evaluation-side")!;
    expect(panel).toHaveAttribute("data-place", "open");
    expect(button).toHaveAttribute("aria-pressed", "false");

    await user.click(button);
    expect(panel).toHaveAttribute("data-place", "full");
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toHaveFocus();
    // The map and the round stay where they were, under the page.
    expect(screen.getByRole("region", { name: "Replay map" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Round player" })).toBeInTheDocument();

    await user.click(button);
    expect(panel).toHaveAttribute("data-place", "open");
    expect(button).toHaveFocus();

    // Esc from the text brings it back, and the caret stays in the text.
    await user.click(button);
    const text = within(page).getByRole("textbox", { name: "Text" });
    await user.click(text);
    await user.keyboard("{Escape}");
    expect(panel).toHaveAttribute("data-place", "open");
    expect(text).toHaveFocus();
    // Beside the map, Esc leaves it open as before.
    await user.keyboard("{Escape}");
    expect(evaluationPage()).toBeInTheDocument();
  });

  it("goes back beside the map before it opens a snapshot", async () => {
    const { user, page } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(2, 3)) });
    await user.click(await within(page).findByRole("button", { name: "Full page" }));
    await user.click(within(page).getByRole("button", { name: "Open in review: Invented snapshot" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Evaluation" })).not.toBeInTheDocument());
    expect(screen.getByRole("tab", { name: "Stats", selected: true })).toBeVisible();
    // Opened again, it is beside the map.
    await user.click(screen.getByRole("tab", { name: "Evaluation" }));
    expect(evaluationPage().closest(".review-evaluation-side")).toHaveAttribute("data-place", "open");
  });

  it("is closed, open or full, can be set from outside, and shrinks before what it was asked to do", () => {
    Element.prototype.animate = vi.fn();
    vi.useFakeTimers();
    try {
      let open = false;
      const { result, rerender } = renderHook(() => useEvaluationPlace(open, next => { open = next; }));
      expect(result.current.place).toBe("closed");
      act(() => result.current.setPlace("full"));
      rerender();
      expect(result.current.place).toBe("full");
      const then = vi.fn();
      act(() => result.current.afterShrink(then));
      expect(result.current.place).toBe("open");
      expect(then).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(280));
      expect(then).toHaveBeenCalledTimes(1);
      act(() => result.current.setPlace("closed"));
      rerender();
      expect(result.current.place).toBe("closed");
    } finally {
      delete (Element.prototype as Partial<Element>).animate;
      vi.useRealTimers();
    }
  });
});

describe("notes with a moment", () => {
  const note: EvaluationBlock = { id: "b-note", kind: "text", text: "Watch the lurk", moment: { round_number: 1, seconds: 42 } };

  it("shows the note's round and moment, and opens them on the Replay", async () => {
    const { user, page } = await openEvaluation({ saved: savedEvaluation([note]) });
    const moment = await within(page).findByRole("button", { name: "Round 1, 0:42" });
    expect(within(page).getByRole("textbox", { name: "Text" })).toHaveValue("Watch the lurk");
    await user.click(moment);
    expect(screen.queryByRole("region", { name: "Evaluation" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Replay", selected: true })).toBeVisible();
    await waitFor(() => expect(screen.getByRole("slider", { name: "Time in round" })).toHaveValue("42"));
  });

  it("shows a snapshot's note as little homie's only while it still holds little homie's words", async () => {
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(2, 3)) });
    const snapshot = await within(page).findByRole("group", { name: "Snapshot, block 1 of 1" });
    const note = within(snapshot).getByRole("textbox", { name: "Note" });
    const saved = () => lastSave(service)?.content.blocks[0];

    await user.type(note, " Watch it.");
    await waitFor(() => expect(saved()).toMatchObject({ note: "Invented note. Watch it.", note_by_little_homie: true }));
    expect(within(snapshot).getByText("Written by little homie")).toBeVisible();

    // Replaced with the coach's own words.
    await user.clear(note);
    await user.type(note, "My own words.");
    await waitFor(() => expect(saved()).toMatchObject({ note: "My own words.", note_by_little_homie: false }));
    expect(within(snapshot).queryByText("Written by little homie")).not.toBeInTheDocument();

    // Little homie's words back, then emptied.
    await user.clear(note);
    await user.type(note, "Invented note.");
    await waitFor(() => expect(saved()).toMatchObject({ note: "Invented note.", note_by_little_homie: true }));
    await user.clear(note);
    await waitFor(() => expect(saved()).toMatchObject({ note: "", note_by_little_homie: false }));
    expect(within(snapshot).queryByText("Written by little homie")).not.toBeInTheDocument();
  });

  it("keeps the moment when the note is edited", async () => {
    const { user, page, service } = await openEvaluation({ saved: savedEvaluation([note]) });
    await user.type(await within(page).findByRole("textbox", { name: "Text" }), " early");
    await waitFor(() => expect(lastSave(service)?.content.blocks).toEqual([{ ...note, text: "Watch the lurk early" }]));
  });
});

describe("the note bar", () => {
  it("is turned on from the player, adds a note at its moment, and stays on after a reload", async () => {
    const { user, service } = openReview({ saved: savedEvaluation([]) });
    const toggle = await screen.findByRole("button", { name: "Write while you watch" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("textbox", { name: /^Note/, hidden: true }).closest(".note-bar")).toHaveAttribute("inert");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    const field = screen.getByRole("textbox", { name: /^Note at Round 1/ });
    await waitFor(() => expect(field).toHaveFocus());
    // Keys typed here are the note's: Space doesn't play the round.
    await user.type(field, "Lurk mid{Enter}");
    await waitFor(() => expect(lastSave(service)?.content.blocks).toEqual([
      { id: expect.any(String), kind: "text", text: "Lurk mid", moment: { round_number: 1, seconds: expect.any(Number) } },
    ]));
    expect(field).toHaveValue("");
    expect(screen.getByText("Added")).toBeVisible();
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("scouter.player")!)).toMatchObject({ noteBar: true });

    cleanup();
    openReview({ saved: service.saved });
    expect(await screen.findByRole("button", { name: "Write while you watch" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("textbox", { name: /^Note at Round 1/ })).not.toHaveFocus();
  });

  it("keeps a note being written, with its moment, while the coach looks at another tab", async () => {
    localStorage.setItem("scouter.player", JSON.stringify({ noteBar: true }));
    const { user } = openReview({ saved: savedEvaluation([]) });
    const field = await screen.findByRole("textbox", { name: /^Note at Round 1/ });
    await user.type(field, "Half a thought");
    const named = field.getAttribute("aria-label")!;
    await user.click(screen.getByRole("tab", { name: "Utility" }));
    expect(screen.queryByRole("textbox", { name: /^Note at/ })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Replay" }));
    expect(screen.getByRole("textbox", { name: named })).toHaveValue("Half a thought");
    expect(screen.getByRole("textbox", { name: named })).not.toHaveFocus();
  });

  it("still has an unfinished note, with its moment, when the coach leaves the game and comes back", async () => {
    localStorage.setItem("scouter.player", JSON.stringify({ noteBar: true }));
    const saved = savedEvaluation([]);
    const { user } = openReview({ saved });
    const field = await screen.findByRole("textbox", { name: /^Note at Round 1/ });
    await user.type(field, "Half a thought");
    const named = field.getAttribute("aria-label")!;
    cleanup();
    openReview({ saved });
    expect(await screen.findByRole("textbox", { name: named })).toHaveValue("Half a thought");
  });

  it("keeps the exact moment the note was started at, not a tenth of a second later", async () => {
    localStorage.setItem("scouter.player", JSON.stringify({ noteBar: true }));
    const { user, service } = openReview({ saved: savedEvaluation([]) });
    const field = await screen.findByRole("textbox", { name: /^Note at Round 1/ });
    fireEvent.change(screen.getByRole("slider", { name: "Time in round" }), { target: { value: "84.47" } });
    await user.type(field, "Everyone alive{Enter}");
    await waitFor(() => expect(lastSave(service)?.content.blocks).toEqual([
      { id: expect.any(String), kind: "text", text: "Everyone alive", moment: { round_number: 1, seconds: 84.47 } },
    ]));
  });

  it("says a failed note once when the evaluation is open beside the map", async () => {
    localStorage.setItem("scouter.player", JSON.stringify({ noteBar: true }));
    let fail = true;
    const { user, service } = await openEvaluation({
      saved: savedEvaluation([]),
      save: () => fail
        ? Response.json({ detail: "The saved work could not be written." }, { status: 503 })
        : new Response(null, { status: 204 }),
    });
    await user.type(screen.getByRole("textbox", { name: /^Note at Round 1/ }), "Lurk{Enter}");
    await waitFor(() => expect(screen.getAllByText(/^Not saved\./)).toHaveLength(2));
    expect(screen.getAllByRole("alert")).toEqual([within(evaluationPage()).getByRole("alert")]);

    // Closed, the note bar says it.
    await user.click(screen.getByRole("tab", { name: "Replay" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Evaluation" })).not.toBeInTheDocument());
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Not saved. The saved work could not be written.");
    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(service.saved?.content.blocks).toHaveLength(1));
  });

  it("says when the evaluation is locked in, and keeps what was typed", async () => {
    localStorage.setItem("scouter.player", JSON.stringify({ noteBar: true }));
    const { user, service } = openReview({ saved: savedEvaluation([], "Done") });
    const field = await screen.findByRole("textbox", { name: /^Note at Round 1/ });
    await user.type(field, "Too late{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not added: the evaluation is locked in");
    expect(field).toHaveValue("Too late");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(service.saves).toHaveLength(0);
  });

  it("says when the evaluation didn't open", async () => {
    localStorage.setItem("scouter.player", JSON.stringify({ noteBar: true }));
    const { user } = openReview({ load: () => Response.json({ detail: "Broken" }, { status: 500 }) });
    const field = await screen.findByRole("textbox", { name: /^Note at Round 1/ });
    await waitFor(() => expect(screen.getByRole("button", { name: "Write while you watch" })).toBeInTheDocument());
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    await user.type(field, "Lurk{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Not added: the evaluation didn't open");
    expect(field).toHaveValue("Lurk");
  });
});

describe("someone who can only view", () => {
  it("reads the evaluation without a way to change it, and sends nothing", async () => {
    const note: EvaluationBlock = { id: "b-note", kind: "text", text: "Watch the lurk", moment: { round_number: 1, seconds: 42 } };
    const { user, page, service } = await openEvaluation({ canEdit: false, saved: savedEvaluation([...everyKind, note]) });
    const title = await within(page).findByRole("textbox", { name: "Title" });
    expect(title).toHaveAttribute("readonly");
    await user.type(title, "changed");
    expect(within(page).queryByRole("group", { name: "Add to the evaluation" })).not.toBeInTheDocument();
    expect(within(page).queryByRole("button", { name: /^(Lock in|Edit|Remove|Drag to reorder|Copy link|Add note)$/ }))
      .not.toBeInTheDocument();
    expect(within(page).queryByRole("button", { name: /^Edit title of/ })).not.toBeInTheDocument();
    // Going back to a moment and a snapshot's view is still there.
    expect(within(page).getByRole("button", { name: "Round 1, 0:42" })).toBeVisible();
    expect(within(page).getByRole("button", { name: "Full page" })).toBeVisible();
    // Nothing about saving, also for a screen reader.
    expect(within(page).getByRole("status")).toBeEmptyDOMElement();
    // No note bar.
    expect(screen.queryByRole("button", { name: "Write while you watch" })).not.toBeInTheDocument();
    expect(document.querySelector(".note-bar")).not.toBeVisible();
    await act(() => new Promise(resolve => setTimeout(resolve, 700)));
    expect(service.requests.filter(request => request.startsWith("PUT"))).toEqual([]);
  });
});

describe("refresh", () => {
  it("reads what someone else saved and merges it in, keeping what is being typed", async () => {
    const { service } = openReview({ saved: savedEvaluation(everyKind.slice(0, 1)) });
    const { result } = renderHook(() => useEvaluation(inventedGame.id, true));
    await waitFor(() => expect(result.current.load.state).toBe("ready"));
    expect(result.current.etag()).toBe('"v1"');

    // Typing waits for its pause while someone else adds a block.
    act(() => result.current.setText("b-heading", "Typed here"));
    service.saveElsewhere(savedEvaluation([everyKind[0], everyKind[1]]));
    await act(() => result.current.refresh());
    expect(result.current.evaluation.blocks).toEqual([{ ...everyKind[0], text: "Typed here" }, everyKind[1]]);
    expect(result.current.etag()).toBe('"v2"');
    await waitFor(() => expect(service.saved?.content.blocks).toEqual([{ ...everyKind[0], text: "Typed here" }, everyKind[1]]));
    await waitFor(() => expect(result.current.etag()).toBe('"v3"'));

    // Nothing new: nothing changes and nothing is sent.
    const saves = service.saves.length;
    await act(() => result.current.refresh());
    expect(service.saves).toHaveLength(saves);
  });

  it("sends by itself what could not be saved, once the service can be reached again", async () => {
    let down = true;
    const { service } = openReview({
      saved: savedEvaluation(everyKind.slice(0, 1)),
      save: () => down ? Response.json({ detail: "Down." }, { status: 503 }) : new Response(null, { status: 204 }),
    });
    const { result } = renderHook(() => useEvaluation(inventedGame.id, true));
    await waitFor(() => expect(result.current.load.state).toBe("ready"));
    act(() => result.current.setText("b-heading", "Typed while it was down"));
    await waitFor(() => expect(result.current.save.state).toBe("failed"));
    const tries = service.saves.length;
    // A refresh alone leaves a failed save to Try again.
    await act(() => result.current.refresh());
    expect(service.saves).toHaveLength(tries);

    down = false;
    await act(() => result.current.catchUp());
    await waitFor(() => expect(result.current.save.state).toBe("saved"));
    expect(service.saved?.content.blocks[0]).toMatchObject({ text: "Typed while it was down" });
    // With everything saved it only reads.
    await act(() => result.current.catchUp());
    expect(service.saves).toHaveLength(tries + 1);
  });

  it("holds what is waiting for the typing pause when the refresh brings a lock from elsewhere", async () => {
    const { service } = openReview({ saved: savedEvaluation(everyKind.slice(0, 1)) });
    const { result } = renderHook(() => useEvaluation(inventedGame.id, true));
    await waitFor(() => expect(result.current.load.state).toBe("ready"));
    act(() => result.current.setText("b-heading", "Typed here"));
    service.saveElsewhere(savedEvaluation(everyKind.slice(0, 1), "Done"));
    await act(() => result.current.refresh());
    expect(result.current.save).toEqual({ state: "held", message: "Locked in elsewhere. Your changes are not saved." });
    expect(result.current.evaluation.status).toBe("Done");
    expect(result.current.evaluation.blocks[0]).toMatchObject({ text: "Typed here" });
    await act(() => new Promise(resolve => setTimeout(resolve, 700)));
    expect(service.saves).toHaveLength(0);
    expect(result.current.addNote("Later", null)).toBe("locked");
    // Unlock and save sends it.
    act(() => result.current.setStatus("In progress"));
    await waitFor(() => expect(service.saved?.content.blocks[0]).toMatchObject({ text: "Typed here" }));
    expect(service.saved?.status).toBe("In progress");
  });
});

describe("working on a game together", () => {
  it("tells the block someone types in until ten seconds after their last key or until they leave it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      openReview({ saved: savedEvaluation(everyKind.slice(0, 2)) });
      const writing = vi.fn();
      function Page() {
        const editor = useEvaluation(inventedGame.id, true);
        return <EvaluationPage editor={editor} matchTitle="" onWriting={writing}
          besideBlock={id => id === "b-text" ? <span>Beside the text</span> : null} />;
      }
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(<Page />);
      const page = await screen.findByRole("region", { name: "Evaluation" });
      const heading = await within(page).findByRole("textbox", { name: "Heading" });
      // The caret resting in a block says nothing.
      await user.click(heading);
      expect(writing).not.toHaveBeenCalled();
      await user.keyboard("x");
      expect(writing).toHaveBeenLastCalledWith("b-heading");
      await act(() => vi.advanceTimersByTimeAsync(9000));
      await user.keyboard("y");
      await act(() => vi.advanceTimersByTimeAsync(9900));
      expect(writing).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(200));
      expect(writing).toHaveBeenLastCalledWith(null);
      expect(heading).toHaveFocus();

      await user.type(within(page).getByRole("textbox", { name: "Text" }), "z");
      expect(writing).toHaveBeenLastCalledWith("b-text");
      await user.click(within(page).getByRole("textbox", { name: "Title" }));
      expect(writing).toHaveBeenLastCalledWith(null);
      expect(writing).toHaveBeenCalledTimes(4);
      // What is beside a block leaves Remove within reach.
      const text = within(page).getByRole("group", { name: "Text, block 2 of 2" });
      expect(within(text).getByText("Beside the text")).toBeVisible();
      expect(within(text).getByRole("button", { name: "Remove" })).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the words both typed in the same note, whoever saves first", async () => {
    const first = savedEvaluation([{ id: "n", kind: "text", text: "First note" }]);
    // The other saves first: this page's save is refused and puts both together.
    const { service } = openReview({ saved: first });
    const { result } = renderHook(() => useEvaluation(inventedGame.id, true));
    await waitFor(() => expect(result.current.load.state).toBe("ready"));
    service.saveElsewhere(savedEvaluation([{ id: "n", kind: "text", text: "First note plus B words" }]));
    act(() => result.current.setText("n", "First note plus A words"));
    await waitFor(() => expect(result.current.save.state).toBe("saved"));
    expect(service.saved?.content.blocks).toEqual([{ id: "n", kind: "text", text: "First note plus A words plus B words" }]);
    expect(result.current.evaluation.blocks).toEqual(service.saved?.content.blocks);
    cleanup();

    // This page saves first, and reads what the other put together.
    const other = openReview({ saved: first });
    const { result: page } = renderHook(() => useEvaluation(inventedGame.id, true));
    await waitFor(() => expect(page.current.load.state).toBe("ready"));
    act(() => page.current.setText("n", "First note plus A words"));
    await waitFor(() => expect(page.current.save.state).toBe("saved"));
    other.service.saveElsewhere(savedEvaluation([{ id: "n", kind: "text", text: "First note plus A words plus B words" }]));
    const saves = other.service.saves.length;
    await act(() => page.current.refresh());
    expect(page.current.evaluation.blocks).toEqual([{ id: "n", kind: "text", text: "First note plus A words plus B words" }]);
    // Nothing more to send: both have the same text.
    await act(() => new Promise(resolve => setTimeout(resolve, 700)));
    expect(other.service.saves).toHaveLength(saves);
  });

  it("keeps the caret in the same words when the other's words come in before it", async () => {
    const { service } = openReview({ saved: savedEvaluation([{ id: "n", kind: "text", text: "note" }]) });
    function Page() {
      return <EvaluationPage editor={useEvaluation(inventedGame.id, true)} matchTitle="" />;
    }
    const user = userEvent.setup();
    render(<Page />);
    const note = await screen.findByRole("textbox", { name: "Text" }) as HTMLTextAreaElement;
    await user.click(note);
    note.setSelectionRange(2, 2);
    fireEvent.select(note);
    service.saveElsewhere(savedEvaluation([{ id: "n", kind: "text", text: "Their note" }]));
    await act(async () => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(note).toHaveValue("Their note"));
    expect([note.selectionStart, note.selectionEnd]).toEqual([8, 8]);
  });
});

describe("changed to Can view while typing", () => {
  function sharedHook(saves?: (document: EvaluationDocument) => Response) {
    const room = { canEdit: true };
    const opened = openReview({ saved: savedEvaluation([{ id: "n", kind: "text", text: "Saved note" }]), save: saves });
    const hook = renderHook(() => useEvaluation(inventedGame.id, true), {
      wrapper: ({ children }) => <RoomContext value={{ room: null, canEdit: room.canEdit, setRoom: () => {} }}>{children}</RoomContext>,
    });
    const change = (canEdit: boolean) => {
      room.canEdit = canEdit;
      hook.rerender();
    };
    return { ...opened, ...hook, change };
  }

  it("sends what was typed before when the service still takes it", async () => {
    const { result, service, change } = sharedHook();
    await waitFor(() => expect(result.current.load.state).toBe("ready"));
    act(() => result.current.setText("n", "Saved note and more"));
    change(false);
    await waitFor(() => expect(service.saved?.content.blocks[0]).toMatchObject({ text: "Saved note and more" }));
    await waitFor(() => expect(result.current.save.state).toBe("saved"));
    expect(result.current.evaluation.blocks[0]).toMatchObject({ text: "Saved note and more" });
  });

  it("puts the saved version back with a short red line when it can't be saved, and never sends it later", async () => {
    let viewOnly = false;
    const { result, service, change } = sharedHook(() => viewOnly
      ? Response.json({ detail: "Only people who can edit save here." }, { status: 403 })
      : new Response(null, { status: 204 }));
    await waitFor(() => expect(result.current.load.state).toBe("ready"));
    act(() => result.current.setText("n", "Saved note and unsaved words"));
    viewOnly = true;
    change(false);
    await waitFor(() => expect(result.current.save).toEqual({ state: "dropped", message: "Not saved: you can only view now." }));
    expect(result.current.evaluation.blocks[0]).toMatchObject({ text: "Saved note" });
    const tries = service.saves.length;

    // Can edit again: the red line goes, and what was not saved is never sent.
    viewOnly = false;
    change(true);
    await waitFor(() => expect(result.current.save.state).toBe("idle"));
    await act(() => result.current.catchUp());
    await act(() => new Promise(resolve => setTimeout(resolve, 700)));
    expect(service.saves).toHaveLength(tries);
    expect(service.saved?.content.blocks[0]).toMatchObject({ text: "Saved note" });
  });

  it("gives up changes held by a lock from elsewhere", async () => {
    const { result, service, change } = sharedHook();
    await waitFor(() => expect(result.current.load.state).toBe("ready"));
    act(() => result.current.setText("n", "Typed here"));
    service.saveElsewhere(savedEvaluation([{ id: "n", kind: "text", text: "Saved note" }], "Done"));
    await act(() => result.current.refresh());
    expect(result.current.save.state).toBe("held");
    change(false);
    await waitFor(() => expect(result.current.save.state).toBe("dropped"));
    expect(result.current.evaluation).toMatchObject({ status: "Done", blocks: [{ text: "Saved note" }] });
    change(true);
    await act(() => new Promise(resolve => setTimeout(resolve, 700)));
    expect(service.saved?.content.blocks[0]).toMatchObject({ text: "Saved note" });
  });

  it("says so in red on the page, on a line of its own", async () => {
    openReview({
      saved: savedEvaluation([{ id: "n", kind: "text", text: "Saved note" }]),
      save: () => Response.json({ detail: "Only people who can edit save here." }, { status: 403 }),
    });
    let setCanEdit: (canEdit: boolean) => void = () => {};
    function Page() {
      const [canEdit, set] = useState(true);
      setCanEdit = set;
      return (
        <RoomContext value={{ room: null, canEdit, setRoom: () => {} }}>
          <Editor />
        </RoomContext>
      );
    }
    function Editor() {
      return <EvaluationPage editor={useEvaluation(inventedGame.id, true)} matchTitle="" />;
    }
    const user = userEvent.setup();
    render(<Page />);
    const note = await screen.findByRole("textbox", { name: "Text" });
    await user.type(note, " and more");
    act(() => setCanEdit(false));
    const line = await screen.findByRole("alert");
    expect(line).toHaveTextContent(/^Not saved: you can only view now\.$/);
    expect(line).toHaveClass("evaluation-saved", "is-failed");
    expect(within(line).queryByRole("button")).toBeNull();
    expect(note).toHaveValue("Saved note");
    expect(note).toHaveAttribute("readonly");
  });
});
