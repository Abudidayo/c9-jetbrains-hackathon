import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inventedGame } from "../../api/fixtures";
import type { components } from "../../api/schema";
import { GameReview } from "../GameReview";
import { useEvaluation } from "./useEvaluation";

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

interface ServiceOptions {
  saved?: EvaluationDocument;
  load?: () => Response | Promise<Response>;
  save?: (document: EvaluationDocument) => Response | Promise<Response>;
}

/** A pretend local service that keeps the evaluation in memory, and the review open on the invented game. */
function openReview({ saved, load, save }: ServiceOptions = {}) {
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
    if (url === "/api/work/my-team") return Response.json({ team_id: "north" });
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
    <MemoryRouter initialEntries={[`/library${gamePath}`]}>
      <Routes><Route path="/library/games/:gameId" element={<GameReview />} /></Routes>
    </MemoryRouter>,
  );
  return { service, user: userEvent.setup() };
}

async function openEvaluation(options?: ServiceOptions) {
  const opened = openReview(options);
  await opened.user.click(await screen.findByRole("button", { name: "Evaluations" }));
  const page = screen.getByRole("dialog", { name: "Evaluations" });
  return { ...opened, page };
}

const blockTexts = () => screen.queryAllByRole("group", { name: /block \d+ of \d+/ })
  .map(block => (block.querySelector("[data-block-text]") as HTMLTextAreaElement).value);

const lastSave = (service: { saves: EvaluationDocument[] }) => service.saves.at(-1);

it("opens at the right end of the tab row as a page over the review, and closes back to the button", async () => {
  const { user, page } = await openEvaluation();
  const button = screen.getByRole("button", { name: "Evaluations" });
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(screen.queryByRole("tab", { name: "Evaluations" })).not.toBeInTheDocument();
  expect(page).toHaveFocus();
  // The review stays where it was underneath: the chosen view is still Replay.
  expect(screen.getByRole("tab", { name: "Replay", selected: true })).toBeVisible();
  // The title shows the match until the coach writes one, as on the board.
  const title = await within(page).findByRole("textbox", { name: "Title" });
  expect(title).toHaveAttribute("placeholder", "North vs South - Ascent, 1 Jan 2030");
  expect(within(page).getByText("Evaluation - 0 blocks")).toBeVisible();
  expect(within(page).getByText("Nothing here yet")).toBeVisible();

  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Evaluations" })).not.toBeInTheDocument());
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute("aria-expanded", "false");

  await user.click(button);
  // Close says so in words beside its X, as on the board.
  expect(screen.getByRole("button", { name: "Close" })).toHaveTextContent("Close");
  await user.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Evaluations" })).not.toBeInTheDocument());

  // Choosing a view closes the page and shows that view.
  await user.click(button);
  await user.click(screen.getByRole("tab", { name: "Stats" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Evaluations" })).not.toBeInTheDocument());
  expect(screen.getByRole("tab", { name: "Stats", selected: true })).toBeVisible();
});

it("adds a heading and body text, saves them in place and moves the status to In progress on the first save", async () => {
  const { user, page, service } = await openEvaluation();
  const status = await within(page).findByRole("button", { name: /^Status:/ });
  expect(status).toHaveAccessibleName("Status: Not started");
  expect(within(page).getByText("Saves on this machine as you write")).toBeVisible();
  // Only headings and body text can be added for now.
  const end = within(page).getAllByRole("button", { name: /Heading|Body text/ });
  expect(end.map(button => button.textContent)).toEqual(["Heading", "Body text"]);

  await user.click(within(page).getByRole("button", { name: "Heading" }));
  const heading = within(page).getByRole("textbox", { name: "Heading" });
  expect(heading).toHaveFocus();
  expect(status).toHaveAccessibleName("Status: In progress");
  await user.type(heading, "Invented plan");
  await user.click(within(page).getAllByRole("button", { name: "Body text" }).at(-1)!);
  await user.type(within(page).getByRole("textbox", { name: "Body text" }), "Invented note");

  await waitFor(() => expect(lastSave(service)?.content.blocks).toEqual([
    { id: expect.any(String), kind: "heading", text: "Invented plan" },
    { id: expect.any(String), kind: "text", text: "Invented note" },
  ]));
  expect(service.saves[0].status).toBe("In progress");
  expect(service.saves.every(save => save.status === "In progress")).toBe(true);
  expect(lastSave(service)).toMatchObject({ schema_version: 1, content: { title: "" } });
  expect(await within(page).findByText("Saved on this machine")).toBeVisible();
  expect(within(page).getByText("Evaluation - 2 blocks")).toBeVisible();

  // Edits in place: a heading changed later is saved as it now reads.
  await user.clear(heading);
  await user.type(heading, "A better invented plan");
  await waitFor(() => expect(lastSave(service)?.content.blocks[0]).toMatchObject({ text: "A better invented plan" }));
  expect(lastSave(service)?.status).toBe("In progress");
});

it("adds a block between two blocks", async () => {
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 2)) });
  const second = await within(page).findByRole("group", { name: "Body text, block 2 of 2" });
  await user.click(within(second).getByRole("button", { name: "Heading" }));
  expect(blockTexts()).toEqual(["Invented heading", "", "Invented body text."]);
  expect(within(page).getByRole("group", { name: "Heading, block 2 of 3" })
    .querySelector("textarea")).toHaveFocus();
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.kind))
    .toEqual(["heading", "heading", "text"]));
});

it("never moves the status by itself once the coach has chosen one", async () => {
  const { user, page, service } = await openEvaluation();
  await user.click(await within(page).findByRole("button", { name: "Body text" }));
  await user.click(await within(page).findByRole("button", { name: /^Status:/ }));
  await user.click(within(page).getByRole("menuitemradio", { name: "Not started" }));
  await waitFor(() => expect(lastSave(service)?.status).toBe("Not started"));
  await user.type(within(page).getByRole("textbox", { name: "Body text" }), "Invented");
  await waitFor(() => expect(lastSave(service)?.content.blocks[0]).toMatchObject({ text: "Invented" }));
  expect(lastSave(service)?.status).toBe("Not started");

  // The dropdown only saves a new choice on confirmation.
  const trigger = within(page).getByRole("button", { name: "Status: Not started" });
  await user.click(trigger);
  expect(within(page).getByRole("menuitemradio", { name: "Not started" })).toHaveFocus();
  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(within(page).getByRole("menuitemradio", { name: "Done" })).toHaveFocus();
  expect(within(page).getByRole("menuitemradio", { name: "Not started" })).toBeChecked();
  await user.keyboard("{Enter}");
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAccessibleName("Status: Done");
  await waitFor(() => expect(lastSave(service)?.status).toBe("Done"));
  await user.type(within(page).getByRole("textbox", { name: "Body text" }), " text");
  await waitFor(() => expect(lastSave(service)?.content.blocks[0]).toMatchObject({ text: "Invented text" }));
  expect(lastSave(service)?.status).toBe("Done");
});

it("keeps the saved status of an evaluation that exists when it is edited", async () => {
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(0, 1), "Not started") });
  await user.type(await within(page).findByRole("textbox", { name: "Heading" }), "!");
  await waitFor(() => expect(lastSave(service)?.content.blocks[0]).toMatchObject({ text: "Invented heading!" }));
  expect(lastSave(service)?.status).toBe("Not started");
});

it("reorders with the arrow buttons and with Alt and the arrow keys, keeping the focus", async () => {
  const blocks = everyKind.slice(0, 2).concat({ id: "b-third", kind: "text", text: "Invented third." });
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(blocks) });
  const first = await within(page).findByRole("group", { name: "Heading, block 1 of 3" });
  expect(within(first).getByRole("button", { name: "Move up" })).toHaveAttribute("aria-disabled", "true");

  // By mouse.
  await user.click(within(first).getByRole("button", { name: "Move down" }));
  expect(blockTexts()).toEqual(["Invented body text.", "Invented heading", "Invented third."]);
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.id))
    .toEqual(["b-text", "b-heading", "b-third"]));

  // By keyboard on the buttons: the focus stays on the button that was pressed.
  const down = within(within(page).getByRole("group", { name: "Heading, block 2 of 3" }))
    .getByRole("button", { name: "Move down" });
  down.focus();
  await user.keyboard("{Enter}");
  expect(blockTexts()).toEqual(["Invented body text.", "Invented third.", "Invented heading"]);
  const moved = within(page).getByRole("group", { name: "Heading, block 3 of 3" });
  expect(within(moved).getByRole("button", { name: "Move down" })).toHaveFocus();
  expect(within(moved).getByRole("button", { name: "Move down" })).toHaveAttribute("aria-disabled", "true");

  // By keyboard while writing: Alt with an arrow key, the cursor staying in the text.
  const third = within(page).getByRole("textbox", { name: "Heading" }) as HTMLTextAreaElement;
  third.focus();
  third.setSelectionRange(3, 3);
  await user.keyboard("{Alt>}{ArrowUp}{ArrowUp}{/Alt}");
  expect(blockTexts()).toEqual(["Invented heading", "Invented body text.", "Invented third."]);
  expect(third).toHaveFocus();
  expect(third.selectionStart).toBe(3);
  await waitFor(() => expect(lastSave(service)?.content.blocks.map(block => block.id))
    .toEqual(["b-heading", "b-text", "b-third"]));
});

it("reorders by dragging a block by its handle", async () => {
  const blocks = everyKind.slice(0, 2).concat({ id: "b-third", kind: "text", text: "Invented third." });
  const { page, service } = await openEvaluation({ saved: savedEvaluation(blocks) });
  await within(page).findByRole("group", { name: "Heading, block 1 of 3" });
  // Each block is 60 pixels tall, one under the other from 100 pixels down.
  const order = () => Array.from(page.querySelectorAll<HTMLElement>("[data-id]"), element => element.dataset.id);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const index = this.dataset.id ? order().indexOf(this.dataset.id) : -1;
    return index < 0 ? new DOMRect(0, 100, 640, 180) : new DOMRect(0, 100 + index * 60, 640, 60);
  });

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
  const handle = within(within(page).getByRole("group", { name: "Body text, block 1 of 3" }))
    .getByRole("button", { name: "Drag to reorder" });
  fireEvent.pointerDown(handle, { button: 0, clientY: 130 });
  fireEvent.pointerMove(document, { clientY: 140 });
  fireEvent.pointerUp(document, { clientY: 140 });
  expect(blockTexts()).toEqual(["Invented body text.", "Invented third.", "Invented heading"]);
  expect(service.saves).toHaveLength(saves);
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
  const body = within(page).getByRole("group", { name: "Body text, block 2 of 2" });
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

  await user.click(await screen.findByRole("button", { name: "Evaluations" }));
  const block = await screen.findByRole("group", { name: "Snapshot, block 1 of 1" });
  expect(within(block).getByRole("textbox", { name: "Note" })).toHaveValue("Invented note.");
  expect(within(block).queryAllByText("Written by little homie")).toHaveLength(byLittleHomie ? 1 : 0);
});

it("shows snapshots and little homie's text that are saved, without offering to add them", async () => {
  const { page } = await openEvaluation({ saved: savedEvaluation(everyKind) });
  expect(await within(page).findByRole("textbox", { name: "Title" })).toHaveValue("Invented title");
  expect(within(page).getByText("Evaluation - 4 blocks")).toBeVisible();
  const snapshot = within(page).getByRole("group", { name: "Snapshot, block 3 of 4" });
  expect(within(snapshot).queryByRole("textbox", { name: "Snapshot title" })).not.toBeInTheDocument();
  // The title stands above the picture, as on the board, and becomes a text box only when it is clicked.
  expect(within(snapshot).getByText("Invented snapshot")).toBeVisible();
  expect(within(snapshot).getByRole("textbox", { name: "Note" })).toHaveValue("Invented note.");
  expect(within(snapshot).getByText("Written by little homie")).toBeVisible();
  const homie = within(page).getByRole("group", { name: "Little homie's text, block 4 of 4" });
  expect(within(homie).getByText("Written by little homie")).toBeVisible();
  expect(within(homie).getByRole("textbox", { name: "Little homie's text" })).toHaveValue("Invented words from little homie.");
  // Snapshots come from the camera and little homie's text from little homie: neither has an add button.
  expect(within(page).queryByRole("button", { name: /^(snapshot|little homie)/i })).not.toBeInTheDocument();
  expect(within(snapshot).getByRole("button", { name: "Open in review: Invented snapshot" })).toBeVisible();
  expect(within(page).getByRole("button", { name: "Status: In progress" })).toBeVisible();
});

it("does not start an empty evaluation when the saved one can't be read", async () => {
  let fail = true;
  const { user, page, service } = await openEvaluation({
    load: () => fail
      ? Response.json({ detail: "The saved work could not be read." }, { status: 503 })
      : Response.json(savedEvaluation(everyKind.slice(0, 1))),
  });
  const alert = await within(page).findByRole("alert");
  expect(alert).toHaveTextContent("Your evaluation could not be opened");
  expect(alert).toHaveTextContent("The saved work could not be read. Nothing has been changed.");
  expect(within(page).queryByRole("textbox")).not.toBeInTheDocument();
  expect(within(page).queryByRole("button", { name: /^Status:/ })).not.toBeInTheDocument();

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
  expect(await within(page).findByText("Saved on this machine")).toBeVisible();
  expect(service.saved?.content.blocks).toHaveLength(1);
});

it("sends saves one after another, the last change last", async () => {
  const held: (() => void)[] = [];
  const { user, page, service } = await openEvaluation({
    save: () => new Promise(resolve => held.push(() => resolve(new Response(null, { status: 204 })))),
  });
  await user.click(await within(page).findByRole("button", { name: "Heading" }));
  await waitFor(() => expect(held).toHaveLength(1));
  await user.click(within(page).getAllByRole("button", { name: "Body text" }).at(-1)!);
  await user.click(await within(page).findByRole("button", { name: /^Status:/ }));
  await user.click(within(page).getByRole("menuitemradio", { name: "Done" }));
  expect(within(page).getByText("Saving...")).toBeVisible();
  // Nothing else is sent while the first save is on its way.
  expect(service.saves).toHaveLength(1);
  held[0]();
  await waitFor(() => expect(held).toHaveLength(2));
  expect(service.saves[1]).toMatchObject({ status: "Done", content: { blocks: [{ kind: "heading" }, { kind: "text" }] } });
  held[1]();
  expect(await within(page).findByText("Saved on this machine")).toBeVisible();
  expect(service.saves).toHaveLength(2);
});

it("is the same after the review is closed and opened again", async () => {
  const first = openReview();
  await first.user.click(await screen.findByRole("button", { name: "Evaluations" }));
  await first.user.click(await screen.findByRole("button", { name: "Body text" }));
  await first.user.type(screen.getByRole("textbox", { name: "Body text" }), "Invented words");
  // Leaving the review straight away still sends what was typed.
  cleanup();
  await waitFor(() => expect(first.service.saved?.content.blocks).toEqual([
    { id: expect.any(String), kind: "text", text: "Invented words" },
  ]));

  const again = openReview({ saved: first.service.saved });
  await again.user.click(await screen.findByRole("button", { name: "Evaluations" }));
  expect(await screen.findByRole("textbox", { name: "Body text" })).toHaveValue("Invented words");
  expect(screen.getByRole("button", { name: "Status: In progress" })).toBeVisible();
});

it("keeps the evaluation in the tab on the hosted sample site and says so", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const { user, page, service } = await openEvaluation();
  await user.click(await within(page).findByRole("button", { name: "Heading" }));
  await user.type(within(page).getByRole("textbox", { name: "Heading" }), "Invented");
  expect(await within(page).findByText("Kept in this tab only. Reloading the page clears it.")).toBeVisible();
  expect(service.requests.filter(request => request.includes("/evaluation"))).toEqual([]);
});

it("keeps the match out of the saved evaluation unless the coach types it as the title", async () => {
  const { user, page, service } = await openEvaluation();
  await user.click(await within(page).findByRole("button", { name: /^Status:/ }));
  await user.click(within(page).getByRole("menuitemradio", { name: "Done" }));
  await waitFor(() => expect(lastSave(service)?.status).toBe("Done"));
  expect(lastSave(service)?.content).toEqual({ title: "", blocks: [] });
  expect(JSON.stringify(service.saves)).not.toMatch(/North|South|Ascent|2030/);

  const title = within(page).getByRole("textbox", { name: "Title" });
  await user.clear(title);
  await user.type(title, "Invented review");
  await waitFor(() => expect(lastSave(service)?.content.title).toBe("Invented review"));
});

it("saves the coach's first choice of Not started, so a later edit keeps it", async () => {
  const first = await openEvaluation();
  await first.user.click(await within(first.page).findByRole("button", { name: /^Status:/ }));
  await first.user.click(within(first.page).getByRole("menuitemradio", { name: "Not started" }));
  await waitFor(() => expect(lastSave(first.service)?.status).toBe("Not started"));
  cleanup();

  const again = await openEvaluation({ saved: first.service.saved });
  await again.user.click(await within(again.page).findByRole("button", { name: "Heading" }));
  await waitFor(() => expect(lastSave(again.service)?.content.blocks).toHaveLength(1));
  expect(lastSave(again.service)?.status).toBe("Not started");
  expect(within(again.page).getByRole("button", { name: "Status: Not started" })).toBeVisible();
});

it("offers changes again that could not be saved after the coach left the review", async () => {
  let fail = true;
  const save = () => fail
    ? Response.json({ detail: "The saved work could not be written." }, { status: 503 })
    : new Response(null, { status: 204 });
  const first = openReview({ saved: savedEvaluation(everyKind.slice(1, 2)), save });
  await first.user.click(await screen.findByRole("button", { name: "Evaluations" }));
  await first.user.type(await screen.findByRole("textbox", { name: "Body text" }), " More invented words.");
  // Leaving the review straight away sends what was typed, and that save fails.
  cleanup();
  await waitFor(() => expect(first.service.saves).toHaveLength(1));
  expect(first.service.saved?.content.blocks[0]).toMatchObject({ text: "Invented body text." });

  const again = openReview({ saved: first.service.saved, save });
  await again.user.click(await screen.findByRole("button", { name: "Evaluations" }));
  const page = screen.getByRole("dialog", { name: "Evaluations" });
  expect(await within(page).findByRole("textbox", { name: "Body text" })).toHaveValue("Invented body text. More invented words.");
  const alert = within(page).getByRole("alert");
  expect(alert).toHaveTextContent("Not saved. The saved work could not be written.");
  // The older saved evaluation was not read over the changes.
  expect(again.service.requests).not.toContain(`GET ${evaluationPath}`);

  fail = false;
  await again.user.click(within(alert).getByRole("button", { name: "Try again" }));
  expect(await within(page).findByText("Saved on this machine")).toBeVisible();
  expect(again.service.saved?.content.blocks[0]).toMatchObject({ text: "Invented body text. More invented words." });
});

it("says when a text is too long to save, and sends nothing until it is shortened", async () => {
  const { page, service } = await openEvaluation({ saved: savedEvaluation(everyKind.slice(1, 2)) });
  const body = await within(page).findByRole("textbox", { name: "Body text" });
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
  expect(await within(page).findByText("Saved on this machine")).toBeVisible();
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
  expect(await within(page).findByText("Saved on this machine")).toBeVisible();
  expect(service.saved?.content.blocks[0]).toMatchObject({ kind: "heading", text: "Invented" });
});

it("stops adding blocks at the most an evaluation can hold, and says so", async () => {
  const full = Array.from({ length: 500 }, (_, index): EvaluationBlock => ({ id: `b-${index}`, kind: "text", text: "" }));
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(full) });
  expect(await within(page).findByText("An evaluation holds up to 500 blocks. Remove one to add another.")).toBeVisible();
  const end = page.querySelector(".evaluation-end") as HTMLElement;
  const add = within(end).getByRole("button", { name: "Body text" });
  expect(add).toHaveAttribute("aria-disabled", "true");
  await user.click(add);
  expect(within(page).getByText("Evaluation - 500 blocks")).toBeVisible();
  expect(service.saves).toHaveLength(0);
}, 20_000);

it("closes with Esc wherever the focus is while it is open, unless a control used the key", async () => {
  const { user, page } = await openEvaluation();
  await within(page).findByRole("button", { name: /^Status:/ });
  const button = screen.getByRole("button", { name: "Evaluations" });

  // On the Evaluations button, outside the page. (A browser gets there with Shift and Tab; this test document
  // doesn't skip the covered review on the way.)
  act(() => button.focus());
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Evaluations" })).not.toBeInTheDocument());
  expect(button).toHaveFocus();

  // A control that handles Esc itself keeps the page open.
  await user.click(button);
  const reopened = screen.getByRole("dialog", { name: "Evaluations" });
  reopened.addEventListener("keydown", event => event.preventDefault());
  within(reopened).getByRole("button", { name: "Close" }).focus();
  await user.keyboard("{Escape}");
  await act(() => new Promise(resolve => setTimeout(resolve, 250)));
  expect(reopened).toBeInTheDocument();
  expect(reopened).not.toHaveClass("is-closing");
});

it("keeps the warning before the page closes while a change is unsent, even after the coach left the review", async () => {
  const held: (() => void)[] = [];
  const first = openReview({
    save: () => new Promise(resolve => held.push(() => resolve(new Response(null, { status: 204 })))),
  });
  await first.user.click(await screen.findByRole("button", { name: "Evaluations" }));
  await first.user.click(await screen.findByRole("button", { name: "Body text" }));
  await waitFor(() => expect(held).toHaveLength(1));
  await first.user.type(screen.getByRole("textbox", { name: "Body text" }), "Invented words");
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
  // Another tab sets the evaluation to Done and adds a block.
  service.saveElsewhere(savedEvaluation(everyKind.slice(0, 2), "Done"));

  await user.type(title, " from tab two");
  await waitFor(() => expect(service.saved?.content.title).toBe("Invented title from tab two"));
  expect(service.saved?.status).toBe("Done");
  expect(service.saved?.content.blocks).toEqual(everyKind.slice(0, 2));
  // This tab now shows what the other one saved.
  expect(within(page).getByRole("button", { name: "Status: Done" })).toBeVisible();
  expect(blockTexts()).toEqual(["Invented heading", "Invented body text."]);
  expect(await within(page).findByText("Saved on this machine")).toBeVisible();

  // A status this tab chooses wins over the other tab's.
  service.saveElsewhere({ ...service.saved!, status: "In progress" });
  await user.click(await within(page).findByRole("button", { name: /^Status:/ }));
  await user.click(within(page).getByRole("menuitemradio", { name: "Not started" }));
  await waitFor(() => expect(service.saved?.status).toBe("Not started"));
});

it("keeps the status another tab chose for a new evaluation when this tab starts writing", async () => {
  const { user, page, service } = await openEvaluation();
  await within(page).findByRole("button", { name: /^Status:/ });
  service.saveElsewhere({ ...savedEvaluation([], "Done"), content: { title: "", blocks: [] } });

  await user.click(within(page).getByRole("button", { name: "Heading" }));
  await waitFor(() => expect(service.saved?.content.blocks).toHaveLength(1));
  expect(service.saved?.status).toBe("Done");
  expect(within(page).getByRole("button", { name: "Status: Done" })).toBeVisible();
});

it("opens an evaluation over the block limit and sends nothing until it fits", async () => {
  const over = Array.from({ length: 501 }, (_, index): EvaluationBlock => ({ id: `b-${index}`, kind: "text", text: "" }));
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(over) });
  expect(await within(page).findByText("An evaluation holds up to 500 blocks. Remove 1 to save it.")).toBeVisible();
  await user.type(within(page).getByRole("textbox", { name: "Title" }), "!");
  const alert = await within(page).findByRole("alert");
  expect(alert).toHaveTextContent("Not saved. An evaluation holds up to 500 blocks. Remove 1 to save it.");
  await act(() => new Promise(resolve => setTimeout(resolve, 700)));
  expect(service.saves).toHaveLength(0);

  const last = within(page).getByRole("group", { name: "Body text, block 501 of 501" });
  await user.click(within(last).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(lastSave(service)?.content.blocks).toHaveLength(500));
  expect(lastSave(service)?.content.title).toBe("Invented title!");
}, 30_000);

it("keeps the block limit when Undo would go over it, and says so", async () => {
  const full = Array.from({ length: 500 }, (_, index): EvaluationBlock => ({ id: `b-${index}`, kind: "text", text: "" }));
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(full) });
  const first = await within(page).findByRole("group", { name: "Body text, block 1 of 500" });
  await user.click(within(first).getByRole("button", { name: "Remove" }));
  await user.click(within(page.querySelector(".evaluation-end") as HTMLElement).getByRole("button", { name: "Body text" }));
  expect(within(page).getByText("Evaluation - 500 blocks")).toBeVisible();

  const undo = within(page).getByRole("button", { name: "Undo" });
  expect(undo).toHaveAttribute("aria-disabled", "true");
  expect(within(page).getByText("Block removed. Remove another block to put it back.")).toBeVisible();
  await user.click(undo);
  expect(within(page).getByText("Evaluation - 500 blocks")).toBeVisible();
  await waitFor(() => expect(lastSave(service)?.content.blocks).toHaveLength(500));
  expect(service.saves.every(save => save.content.blocks.length <= 500)).toBe(true);
}, 30_000);

it("cancels a drag with Esc, and when the page closes during one", async () => {
  const blocks = everyKind.slice(0, 2).concat({ id: "b-third", kind: "text", text: "Invented third." });
  const { user, page, service } = await openEvaluation({ saved: savedEvaluation(blocks) });
  await within(page).findByRole("group", { name: "Heading, block 1 of 3" });
  const order = () => Array.from(page.querySelectorAll<HTMLElement>("[data-id]"), element => element.dataset.id);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const index = this.dataset.id ? order().indexOf(this.dataset.id) : -1;
    return index < 0 ? new DOMRect(0, 100, 640, 180) : new DOMRect(0, 100 + index * 60, 640, 60);
  });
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
  expect(screen.getByRole("dialog", { name: "Evaluations" })).not.toHaveClass("is-closing");
  expect(blockTexts()).toEqual(["Invented heading", "Invented body text.", "Invented third."]);

  // Closing the page during a drag cancels it too.
  fireEvent.pointerDown(grip(), { button: 0, clientY: 130 });
  fireEvent.pointerMove(document, { clientY: 262 });
  within(page).getByRole("button", { name: "Close" }).focus();
  await user.keyboard("{Enter}");
  fireEvent.pointerUp(document, { clientY: 262 });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Evaluations" })).not.toBeInTheDocument());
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
  const body = await within(page).findByRole("textbox", { name: "Body text" });
  const watcher = observed.find(entry => entry.elements.includes(body));
  expect(watcher).toBeDefined();

  // Narrower, the text wraps onto more lines.
  Object.defineProperty(body, "scrollHeight", { configurable: true, value: 96 });
  Object.defineProperty(body, "clientWidth", { configurable: true, value: 300 });
  act(() => watcher!.callback([{ target: body, contentRect: { width: 300 } } as unknown as ResizeObserverEntry],
    {} as ResizeObserver));
  expect(body.style.height).toBe("98px");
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

it("starts a public link with the coach's own title and never puts the match in it", async () => {
  const { user, page } = await openEvaluation();
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const dialog = page.querySelector<HTMLDialogElement>("dialog.share-evaluation")!;
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const publicTitle = () => within(dialog).getByRole("textbox", { name: "Public title" });

  // The title the page shows is the match, so the coach is asked for a public one.
  await user.click(within(page).getByRole("button", { name: "Copy public link" }));
  expect(publicTitle()).toHaveValue("");
  expect(within(dialog).getByText("Your evaluation shows the match as its title, so type a public one.")).toBeVisible();
  await user.click(within(dialog).getByRole("button", { name: "Close" }));

  // A title the coach writes, even after the match shown, is theirs and starts the public title.
  const title = await within(page).findByRole("textbox", { name: "Title" });
  await user.click(title);
  await user.keyboard("{End} review");
  await user.click(within(page).getByRole("button", { name: "Copy public link" }));
  expect(publicTitle()).toHaveValue("review");
  await user.click(within(dialog).getByRole("button", { name: "Copy link" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
  const shared = decodeURIComponent(new URL(writeText.mock.calls[0][0]).hash);
  expect(shared).toContain("review");
  expect(shared).not.toMatch(/North|South|Ascent|2030/);

  // A saved title that names the match is held back.
  await user.click(within(dialog).getByRole("button", { name: "Close" }));
  await user.clear(title);
  await user.type(title, "Recap vs South");
  await user.click(within(page).getByRole("button", { name: "Copy public link" }));
  expect(publicTitle()).toHaveValue("");
  expect(within(dialog).getByText("Your title names the match, so type a public one.")).toBeVisible();
});

it("dismisses the status menu without closing Evaluations or changing status", async () => {
  const { user, page, service } = await openEvaluation();
  const trigger = await within(page).findByRole("button", { name: "Status: Not started" });
  await user.click(trigger);
  expect(within(page).getAllByRole("menuitemradio")).toHaveLength(3);
  await user.keyboard("{ArrowDown}{Escape}");
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(service.saves).toHaveLength(0);
  await user.click(trigger);
  await user.click(within(page).getByRole("textbox", { name: "Title" }));
  expect(within(page).queryByRole("menu")).not.toBeInTheDocument();
});

it.each(["Heading", "Body text"])("puts a %s immediately after a picture with no caption field", async name => {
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
