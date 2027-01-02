import "@testing-library/jest-dom/vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { closeRoomWork, openRoomWork, signOut } from "../../api/client";
import { CopyContext } from "../../share/room";
import { refusedAsViewer, unreachable, workService } from "../workService.testing";
import type { Drawing } from "./drawings";
import { catchUpDrawings, useDrawingEditor } from "./useDrawingEditor";

// Invented drawings on invented games. Each check uses its own game, as the page keeps unsaved drawings in memory.
const line = (id: string): Drawing => ({
  id, kind: "Line", colour: "White", size: "Medium", points: [{ x: 1, y: 0 }, { x: 1, y: 9 }], place: "Replay:1",
});
const drawings = (...content: Drawing[]) => ({ schema_version: 2, updated_at: "2030-01-01T00:00:00Z", content });
const own = (game: string) => `/api/work/games/${game}/drawings`;
const shared = (room: string) => `/api/rooms/${room}/drawings`;
const ids = (list: Drawing[]) => list.map(({ id }) => id);
const idsIn = (document: unknown) => ids((document as { content: Drawing[] }).content);

function open(game: string, room: string | null, canEdit = true) {
  const wrapper = ({ children }: { children: ReactNode }) => <CopyContext value={room}>{children}</CopyContext>;
  return renderHook(({ edit }) => useDrawingEditor(game, true, edit), { wrapper, initialProps: { edit: canEdit } });
}

async function ready(hook: ReturnType<typeof open>) {
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  act(() => hook.result.current.setPlace("Replay:1"));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("sends the person's own unsaved drawings only to their own, also while the shared copy is open", async () => {
  const service = workService({ [own("g-own")]: drawings(line("mine")), [shared("r-own")]: drawings(line("theirs")) });
  const mine = open("g-own", null);
  await ready(mine);
  service.answer("PUT", own("g-own"), unreachable);
  act(() => mine.result.current.commit([...mine.result.current.drawings, line("new")]));
  await waitFor(() => expect(mine.result.current.saveError).not.toBeNull());
  mine.unmount();

  const page = open("g-own", "r-own");
  await ready(page);
  expect(ids(page.result.current.drawings)).toEqual(["theirs"]);
  expect(page.result.current.saveError).toBeNull();
  // Reading again while the live connection is down leaves a save that failed to its own waits.
  await act(() => catchUpDrawings("g-own", false));
  expect(service.puts).toHaveLength(1);
  // Someone else saved in the shared game: the own save that failed is tried again, at its own place.
  await act(() => catchUpDrawings("g-own"));
  expect(service.puts.map(({ path }) => path)).toEqual([own("g-own"), own("g-own")]);
  expect(idsIn(service.saved(own("g-own")))).toEqual(["mine", "new"]);
  expect(idsIn(service.saved(shared("r-own")))).toEqual(["theirs"]);
});

it("drops a drawing whose save is refused after the person was taken out, and keeps it nowhere", async () => {
  const service = workService({ [own("g-out")]: drawings(line("mine")), [shared("r-out")]: drawings(line("theirs")) });
  const page = open("g-out", "r-out");
  await ready(page);
  const release = service.hold("PUT", shared("r-out"), refusedAsViewer);
  act(() => page.result.current.commit([...page.result.current.drawings, line("late")]));
  await waitFor(() => expect(service.asked).toContain(`PUT ${shared("r-out")}`));
  closeRoomWork("g-out", "r-out");
  release();
  await waitFor(() => expect(service.puts).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve, 20));
  page.unmount();
  expect(service.puts.map(({ path }) => path)).toEqual([shared("r-out")]);

  // Asked in again later, the shared game opens as it is saved.
  openRoomWork("r-out");
  const again = open("g-out", "r-out");
  await ready(again);
  expect(ids(again.result.current.drawings)).toEqual(["theirs"]);
  expect(again.result.current.saveError).toBeNull();
  const mine = open("g-out", null);
  await ready(mine);
  expect(ids(mine.result.current.drawings)).toEqual(["mine"]);
});

it("gives way to the saved drawings when a save is refused as Can view, says so, and never sends it later", async () => {
  const service = workService({ [shared("r-view")]: drawings(line("saved")) });
  const page = open("g-view", "r-view");
  await ready(page);
  const release = service.hold("PUT", shared("r-view"), refusedAsViewer);
  act(() => page.result.current.commit([...page.result.current.drawings, line("refused")]));
  await waitFor(() => expect(service.asked).toContain(`PUT ${shared("r-view")}`));
  page.rerender({ edit: false });
  release();
  await waitFor(() => expect(page.result.current.dropped).toBe(true));
  expect(ids(page.result.current.drawings)).toEqual(["saved"]);
  expect(page.result.current.saveError).toBeNull();

  // Others' drawings still come in.
  service.put(shared("r-view"), drawings(line("saved"), line("other")));
  await act(() => catchUpDrawings("g-view"));
  expect(ids(page.result.current.drawings)).toEqual(["saved", "other"]);

  // Can edit again: the words go, and the next drawing saves only itself.
  page.rerender({ edit: true });
  expect(page.result.current.dropped).toBe(false);
  act(() => page.result.current.commit([...page.result.current.drawings, line("next")]));
  await waitFor(() => expect(idsIn(service.saved(shared("r-view")))).toEqual(["saved", "other", "next"]));
  expect(page.result.current.canUndo).toBe(true);
});

it("gives way when the save is refused before the page hears it can only view", async () => {
  const service = workService({ [shared("r-first-403")]: drawings(line("saved")) });
  const page = open("g-first-403", "r-first-403");
  await ready(page);
  service.answer("PUT", shared("r-first-403"), refusedAsViewer);
  act(() => page.result.current.commit([...page.result.current.drawings, line("refused")]));
  await waitFor(() => expect(page.result.current.saveError).not.toBeNull());
  page.rerender({ edit: false });
  await waitFor(() => expect(page.result.current.dropped).toBe(true));
  expect(ids(page.result.current.drawings)).toEqual(["saved"]);
  expect(service.puts).toHaveLength(1);
});

it("reads again once its first read is in, when someone else saved while it was on its way", async () => {
  const service = workService({ [shared("r-late")]: drawings() });
  const release = service.hold("GET", shared("r-late"));
  const page = open("g-late", "r-late");
  await waitFor(() => expect(service.asked).toEqual([`GET ${shared("r-late")}`]));
  service.put(shared("r-late"), drawings(line("first")));
  const caughtUp = catchUpDrawings("g-late");
  release();
  await caughtUp;
  await ready(page);
  await waitFor(() => expect(ids(page.result.current.drawings)).toEqual(["first"]));
});

it("opens with its first read while others keep saving faster than the service answers", async () => {
  const path = shared("r-busy");
  const service = workService({ [path]: drawings(line("first")) });
  const first = service.hold("GET", path);
  const page = open("g-busy", "r-busy");
  await waitFor(() => expect(service.asked).toEqual([`GET ${path}`]));
  service.put(path, drawings(line("first"), line("second")));
  for (let times = 0; times < 3; times += 1) void catchUpDrawings("g-busy", false);
  const second = service.hold("GET", path);
  first();
  await ready(page);
  expect(ids(page.result.current.drawings)).toEqual(["first"]);
  second();
  await waitFor(() => expect(ids(page.result.current.drawings)).toEqual(["first", "second"]));
});

it("shows what each read brings while others keep saving faster than the service answers", async () => {
  const path = shared("r-keeps");
  const service = workService({ [path]: drawings() });
  const page = open("g-keeps", "r-keeps");
  await ready(page);
  service.put(path, drawings(line("first")));
  const first = service.hold("GET", path);
  void catchUpDrawings("g-keeps", false);
  await waitFor(() => expect(service.asked).toHaveLength(2));
  // The next save comes while the read of the one before is still on its way.
  service.put(path, drawings(line("first"), line("second")));
  const second = service.hold("GET", path);
  void catchUpDrawings("g-keeps", false);
  first();
  await waitFor(() => expect(ids(page.result.current.drawings)).toEqual(["first"]));
  second();
  await waitFor(() => expect(ids(page.result.current.drawings)).toEqual(["first", "second"]));
});

it("gets what someone else saved right after this page's own save, before its answer came", async () => {
  const path = shared("r-behind");
  const service = workService({ [path]: drawings() });
  const page = open("g-behind", "r-behind");
  await ready(page);
  const release = service.answerLate(path);
  act(() => page.result.current.commit([line("mine")]));
  await waitFor(() => expect(idsIn(service.saved(path))).toEqual(["mine"]));
  service.put(path, drawings(line("mine"), line("theirs")));
  await act(async () => {
    const caughtUp = catchUpDrawings("g-behind");
    release();
    await caughtUp;
  });
  expect(ids(page.result.current.drawings)).toEqual(["mine", "theirs"]);
});

it("reads only once when nobody asked to catch up meanwhile", async () => {
  const service = workService({ [own("g-read-once")]: drawings(line("mine")) });
  const page = open("g-read-once", null);
  await ready(page);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(service.gets).toEqual([own("g-read-once")]);
});

it.each([
  ["the whole board", () => Response.json({ detail: [{ type: "too_many_values", loc: ["body"], msg: "This holds more than 300,000 values." }] }, { status: 422 })],
  ["the sample site", () => Response.json({ detail: "This is too big to keep on the sample site. Remove some drawings or snapshots." }, { status: 413 })],
])("says there are too many drawings when they are more than %s keeps", async (place, full) => {
  const game = `g-full-${place.length}`;
  const service = workService({ [own(game)]: drawings(line("first")) });
  const page = open(game, null);
  await ready(page);
  service.answer("PUT", own(game), full);
  act(() => page.result.current.commit([...page.result.current.drawings, line("one too many")]));
  await waitFor(() => expect(page.result.current.saveError).toBe("There are too many. Undo or erase some."));
});

it("sends a drawing that waits for its next try before someone signs out", async () => {
  const path = own("g-leaving");
  const service = workService({ [path]: drawings(line("old")) });
  const page = open("g-leaving", null);
  await ready(page);
  service.answer("PUT", path, unreachable);
  act(() => page.result.current.commit([...page.result.current.drawings, line("new")]));
  await waitFor(() => expect(page.result.current.saveError).not.toBeNull());
  service.answer("POST", "/api/auth/sign-out", () => new Response(null, { status: 204 }));
  await act(() => signOut());
  expect(idsIn(service.saved(path))).toEqual(["old", "new"]);
  expect(service.asked.slice(-2)).toEqual([`PUT ${path}`, "POST /api/auth/sign-out"]);
  page.unmount();
});
