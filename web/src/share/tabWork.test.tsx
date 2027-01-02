import "@testing-library/jest-dom/vitest";
import { act, cleanup, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  getEvaluation, getGameWork, getSession, ownCopy, personLeft, saveEvaluation, saveGameWork, shareGame, signedInEvent, takeRoomWorkHome,
} from "../api/client";
import type { Drawing } from "../review/draw/drawings";
import { useDrawingEditor } from "../review/draw/useDrawingEditor";
import type { Evaluation } from "../review/evaluation/useEvaluation";
import { coach, drawings, gameId, member, room, standIn } from "./data.testing";
import { resetRestores } from "./roomStore";
import { openGame } from "./share.testing";
import { addedDrawings, addedEvaluation, addTabWork } from "./tabWork";

beforeEach(() => {
  resetRestores();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const text = (id: string, words = id) => ({ id, kind: "text" as const, text: words });
const evaluation = (title: string, blocks: Evaluation["blocks"], status: Evaluation["status"] = "In progress") =>
  ({ title, blocks, status });
const line = (id: string): Drawing =>
  ({ id, kind: "Arrow", colour: "White", size: "Medium", points: [{ x: 10, y: 10 }, { x: 20, y: 20 }] });

it("adds what the tab wrote since it signed out to the shared game, and takes nothing out of it", () => {
  const base = evaluation("Before", [text("a"), text("b")]);
  // Signed out: a new title, a new note, one note taken out and one changed.
  const tab = evaluation("After", [text("a", "a, more"), text("mine")]);
  // Meanwhile someone invited added a note to the shared game.
  const room = evaluation("Before", [text("a"), text("b"), text("theirs")]);
  expect(addedEvaluation(base, tab, room)).toEqual({
    evaluation: evaluation("After", [text("a", "a, more"), text("b"), text("theirs"), text("mine")]),
    held: false,
  });
  // Added again, nothing goes in twice.
  const once = addedEvaluation(base, tab, room).evaluation;
  expect(addedEvaluation(base, tab, once).evaluation).toEqual(once);
});

it("keeps the shared game's title when both changed it, and the tab's as a heading", () => {
  const room = evaluation("Their title", [text("theirs")]);
  // Another browser, where nothing of the shared game was read.
  const { evaluation: added } = addedEvaluation(null, evaluation("My title", [text("mine")]), room);
  expect(added.title).toBe("Their title");
  expect(added.blocks).toEqual([text("theirs"), { id: expect.any(String), kind: "heading", text: "My title" }, text("mine")]);
});

it("holds what the tab adds when the shared game was locked in, and starts one nobody started", () => {
  const base = evaluation("", []);
  expect(addedEvaluation(base, evaluation("", [text("mine")]), evaluation("", [], "Done")).held).toBe(true);
  expect(addedEvaluation(null, evaluation("", [text("mine")]), evaluation("", [], "Not started")).evaluation.status)
    .toBe("In progress");
});

it("adds the tab's new drawings, keeps one it erased and leaves one the shared game erased erased", () => {
  const base = [line("a"), line("b")];
  const tab = [line("b"), line("mine")];
  const room = [line("a"), line("theirs")];
  expect(addedDrawings(base, tab, room)).toEqual([line("a"), line("theirs"), line("mine")]);
});

const stamp = { schema_version: 1, updated_at: "2030-01-01T00:00:00Z" };
const savedDocument = (title: string, blocks: Evaluation["blocks"], status: Evaluation["status"] = "In progress") =>
  ({ ...stamp, status, content: { title, blocks } });
const answer = (body: unknown, etag: string) => () => Response.json(body, { headers: { ETag: etag } });

it("puts what the owner wrote while signed out into their shared game as they sign in again", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  service.on("GET", "/rooms/room-1/evaluation", answer(savedDocument("Before", [text("a")]), '"1"'));
  // At work in the shared game, then signed out: the tab carries on from the shared game's copy.
  await getEvaluation({ gameId, room: "room-1" });
  takeRoomWorkHome(gameId, "room-1");
  await saveGameWork(gameId, "evaluation", savedDocument("After", [text("a"), text("mine")]));
  service.on("GET", "/rooms", [room()]);
  service.on("GET", "/rooms/room-1/evaluation", answer(savedDocument("Before", [text("a"), text("theirs")]), '"2"'));
  service.on("PUT", "/rooms/room-1/evaluation", answer(null, '"3"'));
  service.on("GET", "/rooms/room-1/drawings", drawings());
  openGame();
  expect(await screen.findByText("read")).toBeVisible();
  const saves = service.called("PUT", "/rooms/room-1/evaluation");
  expect(saves).toHaveLength(1);
  expect(saves[0].body).toMatchObject({ content: { title: "After", blocks: [text("a"), text("theirs"), text("mine")] } });
});

/**
 * An owner who wrote a note and drew an arrow, both called `id`, in this tab before signing in to a game they shared
 * elsewhere. The tab keeps its work between tests, so each uses its own.
 */
async function wroteBeforeSigningIn(id: string) {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  await saveGameWork(gameId, "evaluation", savedDocument("", [text(id)]));
  await saveGameWork(gameId, "drawings", { ...stamp, schema_version: 2, content: [line(id)] });
  service.on("GET", "/rooms", [room()]);
  service.on("GET", "/rooms/room-1/evaluation", answer(savedDocument("", [text("theirs")]), '"1"'));
  service.on("GET", "/rooms/room-1/drawings", drawings());
  service.on("PUT", "/rooms/room-1/evaluation", answer(null, '"2"'));
  service.on("PUT", "/rooms/room-1/drawings", answer(null, '"2"'));
  return service;
}

it("still adds the tab's drawings on Try again when only the evaluation went in", async () => {
  const service = await wroteBeforeSigningIn("half-in");
  service.on("PUT", "/rooms/room-1/drawings", () => Response.json({ detail: "Busy." }, { status: 503 }));
  const { user } = openGame();
  const again = await screen.findByRole("button", { name: "Try again" });
  await waitFor(() => expect(service.called("PUT", "/rooms/room-1/evaluation")).toHaveLength(1));
  const tries = service.called("PUT", "/rooms/room-1/drawings").length;
  service.on("PUT", "/rooms/room-1/drawings", answer(null, '"2"'));
  await user.click(again);
  expect(await screen.findByText("read")).toBeVisible();
  const saves = service.called("PUT", "/rooms/room-1/drawings");
  expect(saves).toHaveLength(tries + 1);
  expect(JSON.stringify(saves.at(-1)?.body)).toContain('"half-in"');
  // The evaluation is in already.
  expect(service.called("PUT", "/rooms/room-1/evaluation")).toHaveLength(1);
});

it("opens the game also when what the tab adds is more than it can hold", async () => {
  const service = await wroteBeforeSigningIn("too-big");
  const tooBig = () => Response.json({ detail: "This is too big." }, { status: 413 });
  service.on("PUT", "/rooms/room-1/evaluation", tooBig);
  service.on("PUT", "/rooms/room-1/drawings", tooBig);
  openGame();
  expect(await screen.findByText("read")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  // The review has the tab's drawing, and says it is not saved, as for a drawing it made itself. It is not sent again.
  const tries = service.called("PUT", "/rooms/room-1/drawings").length;
  const { result } = renderHook(() => useDrawingEditor(gameId, true));
  await waitFor(() => expect(result.current.hasDrawing("too-big")).toBe(true));
  expect(result.current.saveError).toBe("There are too many. Undo or erase some.");
  expect(service.called("PUT", "/rooms/room-1/drawings")).toHaveLength(tries);
});

it("adds it also when the owner signs in on the open game, and the review stays as it is", async () => {
  const service = await wroteBeforeSigningIn("on the open game");
  openGame({ signedIn: "open" });
  expect(await screen.findByText("room none can edit")).toBeVisible();
  const mount = screen.getByText(/^mount/).textContent!;
  // As little homie's own sign-in does, on this very page.
  act(() => { window.dispatchEvent(new CustomEvent(signedInEvent, { detail: coach })); });
  expect(await screen.findByText("room room-1 can edit")).toBeVisible();
  expect(service.called("PUT", "/rooms/room-1/evaluation")[0].body)
    .toMatchObject({ content: { blocks: [text("theirs"), text("on the open game")] } });
  expect(service.called("PUT", "/rooms/room-1/drawings")).toHaveLength(1);
  expect(screen.getByText(mount)).toBeVisible();
  // Asked once, and not again while they are in it.
  expect(service.called("GET", "/rooms")).toHaveLength(1);
});

it("adds it also when Share finds the game was shared before", async () => {
  const service = await wroteBeforeSigningIn("found by Share");
  service.on("GET", "/rooms", []);
  service.on("POST", "/rooms", room());
  service.on("POST", "/rooms/room-1/members", {
    member: member({ id: "m-guest", email: "guest@example.test" }), link: "https://scouter.example.test/invite#token", sent: true,
  });
  const { user } = openGame();
  await user.click(await screen.findByRole("button", { name: "Share" }));
  const pop = await screen.findByRole("dialog", { name: "Share" });
  await user.type(within(pop).getByRole("textbox", { name: "Invite by email" }), "guest@example.test{Enter}");
  await waitFor(() => expect(service.called("PUT", "/rooms/room-1/evaluation")).toHaveLength(1));
  expect(service.called("PUT", "/rooms/room-1/evaluation")[0].body)
    .toMatchObject({ content: { blocks: [text("theirs"), text("found by Share")] } });
  await waitFor(() => expect(service.called("POST", "/rooms/room-1/members")).toHaveLength(1));
});

it("opens the game as the person's own when their sign-in ran out", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  service.on("GET", "/rooms", { detail: "Sign in to use Team Scouter." }, 401);
  openGame();
  expect(await screen.findByText("room none can edit")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

it("leaves out what was written before someone else signed in, as it can be theirs", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  const signIn = (person: typeof coach) => {
    service.on("GET", "/auth/session", person);
    return getSession();
  };
  await signIn(coach);
  service.on("GET", "/rooms/room-1/evaluation", answer(savedDocument("Before", [text("a")]), '"1"'));
  await getEvaluation({ gameId, room: "room-1" });
  takeRoomWorkHome(gameId, "room-1");
  personLeft();
  // Someone else writes in the open game, then signs in. The owner is back after them.
  await saveGameWork(gameId, "evaluation", savedDocument("Before", [text("a"), text("someone else's")]));
  await signIn({ name: "Someone Else", email: "else@example.test" });
  await signIn(coach);
  service.on("GET", "/rooms", [room()]);
  service.on("GET", "/rooms/room-1/drawings", drawings());
  openGame();
  expect(await screen.findByText("read")).toBeVisible();
  expect(service.calls.filter((call) => call.method === "PUT")).toEqual([]);
});

/** Signs in as `person`, as the page finds out. */
function signsIn(service: ReturnType<typeof standIn>, person: typeof coach) {
  service.on("GET", "/auth/session", person);
  return getSession();
}

/** An answer that waits until it is let go. */
function late(answered: () => Response) {
  let letGo = () => {};
  const gate = new Promise<void>((resolve) => { letGo = resolve; });
  return { handler: () => gate.then(answered), letGo };
}

it.each([
  ["read of the evaluation", "GET", "/rooms/room-1/evaluation", answer(savedDocument("Shared", [text("theirs")]), '"1"')],
  ["save of the evaluation", "PUT", "/rooms/room-1/evaluation", answer(null, '"2"')],
  ["refused save of the evaluation", "PUT", "/rooms/room-1/evaluation",
    () => Response.json({ detail: "This is too big." }, { status: 413 })],
  ["read of the drawings", "GET", "/rooms/room-1/drawings", drawings()],
  ["save of the drawings", "PUT", "/rooms/room-1/drawings", answer(null, '"2"')],
])("keeps nothing of the owner for who signs in before the %s is answered", async (name, method, path, answered) => {
  await signsIn(standIn(), coach);
  const service = await wroteBeforeSigningIn(`late ${name}`);
  const { handler, letGo } = late(answered);
  service.on(method, path, handler);
  const added = addTabWork(gameId, "room-1").then(() => "added", (error: Error) => error.name);
  await waitFor(() => expect(service.called(method, path)).toHaveLength(1));

  await signsIn(service, { name: "Next Person", email: `next ${name}@example.test` });
  const sent = service.calls.length;
  letGo();
  expect(await added).toBe("AbortError");
  await expect(getGameWork(gameId, "evaluation")).rejects.toMatchObject({ status: 404 });
  await expect(getGameWork(gameId, "drawings")).rejects.toMatchObject({ status: 404 });
  // And what the next person writes stays theirs, in the tab.
  await saveEvaluation(ownCopy(gameId), savedDocument("Next", []), null);
  expect(service.calls).toHaveLength(sent);
});

it("shares nothing for who signs in before the owner's share is answered", async () => {
  await signsIn(standIn(), coach);
  const service = await wroteBeforeSigningIn("late share");
  const { handler, letGo } = late(() => Response.json(room()));
  service.on("POST", "/rooms", handler);
  const shared = shareGame(gameId).then(() => "shared", (error: Error) => error.name);
  await signsIn(service, { name: "Next Person", email: "next to share@example.test" });
  const sent = service.calls.length;
  letGo();
  expect(await shared).toBe("AbortError");
  await saveEvaluation(ownCopy(gameId), savedDocument("Next", []), null);
  expect(service.calls).toHaveLength(sent);
});

it("never puts the work of someone invited into the game they were invited to", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  await saveGameWork(gameId, "evaluation", savedDocument("Private", [text("private")]));
  const service = standIn();
  service.on("GET", "/rooms", [room({ id: "room-2", role: "edit", members: [] })]);
  service.on("GET", "/rooms/room-2/drawings", drawings());
  openGame({ entry: `/library/games/${gameId}?room=room-2` });
  expect(await screen.findByText("read")).toBeVisible();
  await waitFor(() => expect(screen.getByText("room room-2 can edit")).toBeVisible());
  expect(service.calls.filter((call) => call.method !== "GET")).toEqual([]);
});
