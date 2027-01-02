import "@testing-library/jest-dom/vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { closeRoomWork, evaluationSavesSettled, getDrawings, getSession, openRoomWork, saveDrawings, signOut } from "../../api/client";
import { CopyContext, RoomContext, useWorkCopy } from "../../share/room";
import { refusedAsViewer, unreachable, workService } from "../workService.testing";
import { useEvaluation } from "./useEvaluation";

// Invented games and shared games. Each check uses its own, as the page keeps unsaved work in memory.
const evaluation = (text: string) => ({
  schema_version: 1, updated_at: "2030-01-01T00:00:00Z", status: "In progress",
  content: { title: "", blocks: [{ id: "note", kind: "text", text }] },
});
const own = (game: string) => `/api/work/games/${game}/evaluation`;
const shared = (room: string) => `/api/rooms/${room}/evaluation`;
const textOf = (document: unknown) => (document as ReturnType<typeof evaluation>).content.blocks.map(({ text }) => text);

function open(game: string, room: string | null, canEdit = true) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RoomContext value={{ room: null, canEdit, setRoom: () => {} }}>
      <CopyContext value={room}>{children}</CopyContext>
    </RoomContext>
  );
  return renderHook(() => useEvaluation(game, true), { wrapper });
}

async function ready(hook: ReturnType<typeof open>) {
  await waitFor(() => expect(hook.result.current.load.state).toBe("ready"));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("drops what was typed in a shared game when the person is taken out, and never saves it to their own", async () => {
  const service = workService({ [own("g-161")]: evaluation("Keep my own plan"), [shared("r-161")]: evaluation("Shared plan") });
  const page = open("g-161", "r-161");
  await ready(page);
  act(() => page.result.current.setText("note", "Shared plan - wait until 20s"));
  // Taken out within the typing pause: the review closes and sends what was waiting.
  closeRoomWork("g-161", "r-161");
  page.unmount();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(service.puts).toEqual([]);

  const mine = open("g-161", null);
  await ready(mine);
  expect(textOf({ content: mine.result.current.evaluation })).toEqual(["Keep my own plan"]);
  openRoomWork("r-161");
});

it("keeps nothing of a save refused on its way after the person was taken out, for any copy", async () => {
  const service = workService({ [own("g-way")]: evaluation("Mine"), [shared("r-way")]: evaluation("Theirs") });
  const page = open("g-way", "r-way");
  await ready(page);
  const release = service.hold("PUT", shared("r-way"), refusedAsViewer);
  act(() => page.result.current.setStatus("Done"));
  await waitFor(() => expect(page.result.current.save.state).toBe("saving"));
  closeRoomWork("g-way", "r-way");
  release();
  await waitFor(() => expect(page.result.current.save.state).toBe("dropped"));
  page.unmount();

  // Asked in again later, the shared game opens as it is saved, not with what was refused.
  openRoomWork("r-way");
  const again = open("g-way", "r-way");
  await ready(again);
  expect(again.result.current.evaluation.status).toBe("In progress");
  expect(service.puts.map(({ path }) => path)).toEqual([shared("r-way")]);
});

it("never opens or sends the person's unsaved own work in the shared copy of the same game", async () => {
  const service = workService({ [own("g-back")]: evaluation("Mine"), [shared("r-back")]: evaluation("Theirs") });
  const mine = open("g-back", null);
  await ready(mine);
  service.answer("PUT", own("g-back"), unreachable);
  act(() => mine.result.current.setStatus("Done"));
  await waitFor(() => expect(mine.result.current.save.state).toBe("failed"));
  mine.unmount();

  const page = open("g-back", "r-back");
  await ready(page);
  expect(page.result.current.evaluation.status).toBe("In progress");
  expect(page.result.current.save.state).toBe("idle");
  await act(() => page.result.current.catchUp());
  page.unmount();
  expect(service.puts.map(({ path }) => path)).toEqual([own("g-back")]);

  // Back on their own, what could not be saved is offered again.
  const back = open("g-back", null);
  await ready(back);
  expect(back.result.current.evaluation.status).toBe("Done");
  expect(back.result.current.save.state).toBe("failed");
});

it("reads again once its first read is in, when someone else saved while it was on its way", async () => {
  const service = workService({ [shared("r-first")]: evaluation("") });
  const release = service.hold("GET", shared("r-first"));
  const page = open("g-first", "r-first");
  await waitFor(() => expect(service.asked).toEqual([`GET ${shared("r-first")}`]));
  // The first read left before this save, and the page hears of the save before its answer comes.
  service.put(shared("r-first"), evaluation("First note"));
  act(() => { void page.result.current.refresh(); });
  release();
  await waitFor(() => expect(textOf({ content: page.result.current.evaluation })).toEqual(["First note"]));
});

it("opens with its first read while others keep saving faster than the service answers", async () => {
  const path = shared("r-busy");
  const service = workService({ [path]: evaluation("First note") });
  const first = service.hold("GET", path);
  const page = open("g-busy", "r-busy");
  await waitFor(() => expect(service.asked).toEqual([`GET ${path}`]));
  service.put(path, evaluation("Second note"));
  for (let times = 0; times < 3; times += 1) act(() => { void page.result.current.refresh(); });
  const second = service.hold("GET", path);
  first();
  await ready(page);
  expect(textOf({ content: page.result.current.evaluation })).toEqual(["First note"]);
  await waitFor(() => expect(service.asked).toHaveLength(2));
  second();
  await waitFor(() => expect(textOf({ content: page.result.current.evaluation })).toEqual(["Second note"]));
});

it("reads again after a first read that found nothing saved, when someone else then saved", async () => {
  const service = workService();
  const release = service.hold("GET", shared("r-empty"));
  const page = open("g-empty", "r-empty");
  await waitFor(() => expect(service.asked).toEqual([`GET ${shared("r-empty")}`]));
  service.put(shared("r-empty"), evaluation("First note"));
  act(() => { void page.result.current.refresh(); });
  release();
  await waitFor(() => expect(textOf({ content: page.result.current.evaluation })).toEqual(["First note"]));
});

it("has the newest of two saves when the second comes while the first is still being read", async () => {
  const path = shared("r-two");
  const service = workService({ [path]: evaluation("Hold the pu") });
  const page = open("g-two", "r-two");
  await ready(page);
  // Each read holds what was saved when it left, and the older one is answered first.
  const releases = ["Hold the pus", "Hold the push"].map((text) => {
    service.put(path, evaluation(text));
    const release = service.hold("GET", path);
    act(() => { void page.result.current.refresh(); });
    return release;
  });
  for (const release of releases) await act(async () => {
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(textOf({ content: page.result.current.evaluation })).toEqual(["Hold the push"]);
  expect(service.puts).toEqual([]);
});

it("reads only once when nobody asked to catch up meanwhile", async () => {
  const service = workService({ [own("g-once")]: evaluation("Mine") });
  const page = open("g-once", null);
  await ready(page);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(service.gets).toEqual([own("g-once")]);
});

/** Someone is signed in on this page, as the next check of the session finds. */
async function here(service: ReturnType<typeof workService>, name: string) {
  service.answer("GET", "/api/auth/session", () => Response.json({ email: `${name}@example.test`, name }));
  await getSession();
}

it("stops queued evaluation edits once someone else is signed in", async () => {
  const path = own("g-person");
  const service = workService({ [path]: evaluation("Initial") });
  await here(service, "first");
  const page = open("g-person", null);
  await ready(page);
  const release = service.answerLate(path);
  act(() => page.result.current.addNote("First", null));
  await waitFor(() => expect(service.puts).toHaveLength(1));
  act(() => page.result.current.setTitle("Private correction"));
  page.unmount();
  await here(service, "second");
  release();
  await evaluationSavesSettled();
  expect(service.puts).toHaveLength(1);
});

it("stops a drawing save that was still reading when someone else signed in", async () => {
  const path = "/api/work/games/g-drawing/drawings";
  const document = { schema_version: 1, updated_at: "2030-01-01T00:00:00Z", content: [] };
  const service = workService({ [path]: document });
  await here(service, "first");
  const page = renderHook(() => useWorkCopy("g-drawing"));
  const copy = page.result.current;
  const release = service.hold("GET", path);
  const reading = getDrawings(copy);
  page.unmount();
  await here(service, "second");
  release();
  const { etag } = await reading;
  await expect(saveDrawings(copy, document, etag)).rejects.toThrow();
  expect(service.puts).toEqual([]);
  const next = renderHook(() => useWorkCopy("g-drawing"));
  await saveDrawings(next.result.current, document, etag);
  expect(service.puts).toHaveLength(1);
});

it.each(["refresh", "retry", "another writer"])("keeps corrections after a lost save reply - %s", async scenario => {
  const room = `lost-${scenario.replace(" ", "-")}`;
  const path = shared(room);
  const service = workService({ [path]: evaluation("Initial") });
  const page = open("g-lost", room);
  await ready(page);
  const release = service.hold("PUT", path, body => {
    service.put(path, scenario === "another writer" ? evaluation("Watch mid") : body);
    return new Response(null, { status: 502 });
  });
  act(() => {
    page.result.current.setText("note", "Rush A");
    page.result.current.flush();
    page.result.current.setText("note", "Hold B");
  });
  release();
  await waitFor(() => expect(page.result.current.save.state).toBe("failed"));
  if (scenario === "retry") {
    service.answer("PUT", path, () => Response.json({ detail: "Changed" }, { status: 412 }));
    act(() => page.result.current.flush());
  } else {
    await act(() => page.result.current.catchUp());
  }
  await waitFor(() => expect(page.result.current.save.state).toBe("saved"));
  const expected = scenario === "another writer" ? "Hold B Watch mid" : "Hold B";
  expect(textOf(service.saved(path))).toEqual([expected]);
  expect(textOf({ content: page.result.current.evaluation })).toEqual([expected]);
  page.unmount();
});

it("replaces words from a lost save also when someone else saved after it", async () => {
  const path = shared("r-lost-then-theirs");
  const service = workService({ [path]: evaluation("Initial") });
  const page = open("g-lost-then-theirs", "r-lost-then-theirs");
  await ready(page);
  service.answer("PUT", path, () => {
    service.put(path, { ...evaluation("Rush A"), content: { ...evaluation("Rush A").content, title: "Their title" } });
    return new Response(null, { status: 502 });
  });
  act(() => {
    page.result.current.setText("note", "Rush A");
    page.result.current.flush();
  });
  await waitFor(() => expect(page.result.current.save.state).toBe("failed"));
  act(() => page.result.current.setText("note", "Hold B"));
  await act(() => page.result.current.catchUp());
  await waitFor(() => expect(page.result.current.save.state).toBe("saved"));
  expect(service.saved(path)).toMatchObject({ content: { title: "Their title" } });
  expect(textOf(service.saved(path))).toEqual(["Hold B"]);
  page.unmount();
});

it("replaces the words of any save whose answer was lost, not only the last one", async () => {
  const path = own("g-lost-twice");
  const service = workService({ [path]: evaluation("Initial") });
  const page = open("g-lost-twice", null);
  await ready(page);
  const send = async (text: string) => {
    act(() => {
      page.result.current.setText("note", text);
      page.result.current.flush();
    });
    await waitFor(() => expect(page.result.current.save.state).toBe("failed"));
  };
  // The first save is written and its answer lost. The second never arrives.
  service.answer("PUT", path, (body) => {
    service.put(path, body);
    return new Response(null, { status: 502 });
  });
  await send("Rush A");
  act(() => page.result.current.setText("note", "Hold B"));
  service.answer("PUT", path, () => new Response(null, { status: 502 }));
  await send("Hold B");

  service.answer("PUT", path, () => Response.json({ detail: "Changed" }, { status: 412 }));
  act(() => {
    page.result.current.setText("note", "Hold B now");
    page.result.current.flush();
  });
  await waitFor(() => expect(page.result.current.save.state).toBe("saved"));
  expect(textOf(service.saved(path))).toEqual(["Hold B now"]);
  page.unmount();
});

const signOutPath = "/api/auth/sign-out";

it("sends what was typed last before someone signs out", async () => {
  const path = own("g-sign-out");
  const service = workService({ [path]: evaluation("Initial") });
  const page = open("g-sign-out", null);
  await ready(page);
  act(() => page.result.current.setText("note", "Typed last"));
  service.answer("POST", signOutPath, () => new Response(null, { status: 204 }));
  await act(() => signOut());
  expect(service.asked.slice(-2)).toEqual([`PUT ${path}`, `POST ${signOutPath}`]);
  expect(textOf(service.saved(path))).toEqual(["Typed last"]);
  page.unmount();
});

it("signs out all the same when the last save gets no answer", async () => {
  const path = own("g-silent");
  const service = workService({ [path]: evaluation("Initial") });
  const page = open("g-silent", null);
  await ready(page);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const release = service.hold("PUT", path);
  act(() => page.result.current.setText("note", "Typed last"));
  service.answer("POST", signOutPath, () => new Response(null, { status: 204 }));
  const leaving = signOut();
  await vi.advanceTimersByTimeAsync(2900);
  expect(service.asked).not.toContain(`POST ${signOutPath}`);
  await vi.advanceTimersByTimeAsync(200);
  await leaving;
  expect(service.asked.at(-1)).toBe(`POST ${signOutPath}`);
  vi.useRealTimers();
  release();
  page.unmount();
});

it("keeps what could not be saved for the same person, and never shows it to someone else", async () => {
  const path = own("g-back-again");
  const service = workService({ [path]: evaluation("Initial") });
  await here(service, "first");
  const page = open("g-back-again", null);
  await ready(page);
  service.answer("PUT", path, unreachable);
  act(() => {
    page.result.current.setText("note", "Not saved yet");
    page.result.current.flush();
  });
  await waitFor(() => expect(page.result.current.save.state).toBe("failed"));
  page.unmount();

  await here(service, "first");
  const again = open("g-back-again", null);
  await ready(again);
  expect(textOf({ content: again.result.current.evaluation })).toEqual(["Not saved yet"]);
  again.unmount();

  await here(service, "second");
  const other = open("g-back-again", null);
  await ready(other);
  expect(textOf({ content: other.result.current.evaluation })).toEqual(["Initial"]);
  expect(other.result.current.save.state).toBe("idle");
  other.unmount();
});

/** A shared game whose access can change while it is open. */
function openWithAccess(game: string, room: string) {
  const access = { canEdit: true };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RoomContext value={{ room: null, canEdit: access.canEdit, setRoom: () => {} }}>
      <CopyContext value={room}>{children}</CopyContext>
    </RoomContext>
  );
  const hook = renderHook(() => useEvaluation(game, true), { wrapper });
  const setCanEdit = (canEdit: boolean) => {
    access.canEdit = canEdit;
    hook.rerender();
  };
  return { ...hook, setCanEdit };
}

it("keeps what was written after Can edit came back while the saved evaluation was read for Can view", async () => {
  const path = shared("r-back-edit");
  const service = workService({ [path]: evaluation("Cover A") });
  const page = openWithAccess("g-back-edit", "r-back-edit");
  await ready(page);
  // The save on its way arrives after the change to Can view, and so does the one sent just after it.
  const releaseSave = service.hold("PUT", path, refusedAsViewer);
  act(() => {
    page.result.current.setText("note", "Call before view");
    page.result.current.flush();
  });
  page.setCanEdit(false);
  service.answer("PUT", path, refusedAsViewer);
  const releaseRead = service.hold("GET", path);
  releaseSave();
  await waitFor(() => expect(service.asked.at(-1)).toBe(`GET ${path}`));
  // Can edit again, and writing, before the saved evaluation comes in.
  page.setCanEdit(true);
  act(() => page.result.current.setText("note", "New plan after edit"));
  releaseRead();
  await waitFor(() => expect(page.result.current.save.state).toBe("saved"));
  expect(textOf({ content: page.result.current.evaluation })).toEqual(["New plan after edit"]);
  expect(textOf(service.saved(path))).toEqual(["New plan after edit"]);
  page.unmount();
});

it("keeps what someone else wrote in a removed note that Undo puts back after their save", async () => {
  const path = shared("r-undo-late");
  const notes = (...texts: string[]) => ({
    ...evaluation(""), content: { title: "", blocks: texts.map((text, index) => ({ id: `n${index}`, kind: "text", text })) },
  });
  const service = workService({ [path]: notes("Opening", "Hold A", "Retake") });
  const page = open("g-undo-late", "r-undo-late");
  await ready(page);
  let removed: ReturnType<typeof page.result.current.remove> = null;
  act(() => { removed = page.result.current.remove("n1"); });
  await waitFor(() => expect(page.result.current.save.state).toBe("saved"));
  // Someone else was typing in it, and saved after the removal: their save keeps it, with their words.
  service.put(path, notes("Opening", "Hold A only until the flash", "Retake"));
  service.answer("PUT", path, () => Response.json({ detail: "Changed" }, { status: 412 }));
  act(() => page.result.current.restore(removed!));
  await waitFor(() => expect(page.result.current.save.state).toBe("saved"));
  expect(textOf(service.saved(path))).toEqual(["Opening", "Hold A only until the flash", "Retake"]);
  expect(textOf({ content: page.result.current.evaluation })).toEqual(["Opening", "Hold A only until the flash", "Retake"]);
  page.unmount();
});
