import "@testing-library/jest-dom/vitest";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDrawings, saveDrawings, saveGameWork } from "../api/client";
import { keepRoom, resetRestores, restoreKept } from "./roomStore";
import { coach, drawings, gameId, member, nothingSaved, room, standIn } from "./data.testing";
import { openGame } from "./share.testing";

const work = (id: string) => `/rooms/${id}/drawings`;
const ownWork = `/work/games/${gameId}/drawings`;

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

it("reads a shared game's work in its room from the first read on the coach's own service", async () => {
  const service = standIn();
  service.on("GET", "/rooms", [room()]);
  service.on("GET", work("room-1"), drawings());
  openGame();
  expect(await screen.findByText("read")).toBeVisible();
  expect(service.called("GET", ownWork)).toHaveLength(0);
  expect(service.called("GET", work("room-1"))).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Share" })).toBeVisible();
});

it("opens a game nobody shared as before, with Share", async () => {
  const service = standIn();
  service.on("GET", "/rooms", [room({ game_id: "another.game" })]);
  service.on("GET", ownWork, drawings());
  openGame();
  expect(await screen.findByText("read")).toBeVisible();
  expect(screen.getByText("room none can edit")).toBeVisible();
  expect(screen.getByRole("button", { name: "Share" })).toBeVisible();
});

it("asks nothing on the hosted site while nobody is signed in, and shows the game straight away", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  openGame({ signedIn: "open" });
  // The hosted site keeps the work in the tab: nothing saved yet, and no call made.
  expect(screen.getByText("reading")).toBeVisible();
  expect(await screen.findByText("No saved work here yet.")).toBeVisible();
  expect(service.calls).toEqual([]);
  expect(screen.getByRole("button", { name: "Share" })).toBeVisible();
});

it("opens someone else's shared game from the address, without Share", async () => {
  const service = standIn();
  service.on("GET", "/rooms", [room({ id: "room-2", role: "view", owner: "Invented Owner", members: [] })]);
  service.on("GET", work("room-2"), drawings());
  openGame({ entry: `/library/games/${gameId}?room=room-2` });
  expect(await screen.findByText("read")).toBeVisible();
  expect(screen.getByText("room room-2 can view")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
});

it("shares the open game without reloading it, and reads and saves in the room from then on", async () => {
  const service = standIn();
  service.on("GET", "/rooms", []);
  service.on("GET", ownWork, drawings());
  const { user } = openGame();
  expect(await screen.findByText("read")).toBeVisible();
  const mount = screen.getByText(/^mount /).textContent;
  await user.type(screen.getByRole("textbox", { name: "Typed" }), "half a note");
  await user.click(screen.getByRole("button", { name: "Share as owner" }));
  expect(screen.getByText("room room-1 can edit")).toBeVisible();
  // The same review, with what was typed.
  expect(screen.getByText(/^mount /)).toHaveTextContent(mount!);
  expect(screen.getByRole("textbox", { name: "Typed" })).toHaveValue("half a note");
});

it("takes the person out to the Library when the address names a shared game they are not in", async () => {
  const service = standIn();
  service.on("GET", "/rooms", []);
  openGame({ entry: `/library/games/${gameId}?room=room-9` });
  expect(await screen.findByText("Library That game is no longer shared with you.")).toBeVisible();
});

it("takes the person out when the room refuses them", async () => {
  const service = standIn();
  service.on("GET", "/rooms", [room({ role: "edit", members: [] })]);
  service.on("GET", work("room-1"), { detail: "You are not in this game." }, 403);
  openGame();
  expect(await screen.findByText("Library That game is no longer shared with you.")).toBeVisible();
});

it("takes someone out of another person's game when they are told they are no longer in it", async () => {
  const service = standIn();
  service.on("GET", "/rooms", [room({ role: "edit", members: [] })]);
  service.on("GET", work("room-1"), drawings());
  const { user } = openGame();
  expect(await screen.findByText("read")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Take out" }));
  expect(await screen.findByText("Library That game is no longer shared with you.")).toBeVisible();
});

it("keeps the owner in their game when it stops being shared", async () => {
  const service = standIn();
  service.on("GET", "/rooms", [room()]);
  service.on("GET", work("room-1"), drawings());
  const { user } = openGame();
  expect(await screen.findByText("read")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Take out" }));
  expect(screen.getByText("room none can edit")).toBeVisible();
});

it("opens a shared game again after the hosted site restarted, with its grant, its people and the tab's work", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const guest = member({ email: "guest@example.test" });
  window.sessionStorage.setItem("scouter:rooms", JSON.stringify({
    "room-1": { grant: "invented-grant", gameId, owner: coach.name, role: "owner", members: [guest] },
  }));
  window.localStorage.setItem("scouter:signed-in", "1");
  await saveGameWork(gameId, "drawings", { schema_version: 1, updated_at: "2030-01-01T00:00:00Z", content: [] });
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  service.on("GET", "/rooms", []);
  service.on("POST", "/rooms/restore", room({ members: [guest] }));
  service.on("GET", work("room-1"), drawings());
  openGame({ signedIn: "open" });
  expect(await screen.findByText("read")).toBeVisible();
  expect(service.called("POST", "/rooms/restore")).toEqual([expect.objectContaining({
    body: expect.objectContaining({ grant: "invented-grant", members: [guest], drawings: expect.objectContaining({ content: [] }) }),
  })]);
  expect(screen.getByText("room room-1 can edit")).toBeVisible();
});

it("opens a shared game again once when its work answers 404 after a restart, and carries on", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  window.localStorage.setItem("scouter:signed-in", "1");
  const service = standIn();
  let gone = true;
  service.on("GET", "/auth/session", coach);
  service.on("GET", "/rooms", [room({ role: "edit", members: [] })]);
  service.on("POST", "/rooms/restore", () => {
    gone = false;
    return Response.json(room({ role: "edit", members: [] }));
  });
  service.on("GET", work("room-1"), () => gone ? Response.json({ detail: "This game is no longer shared." }, { status: 404 })
    : drawings()());
  openGame({ signedIn: "open" , entry: `/library/games/${gameId}?room=room-1` });
  expect(await screen.findByText("read")).toBeVisible();
  expect(service.called("POST", "/rooms/restore")).toHaveLength(1);
  expect(service.called("GET", work("room-1"))).toHaveLength(2);
});

it("opens a shared game again after each restart of the hosted site, not only the first", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  window.localStorage.setItem("scouter:signed-in", "1");
  const service = standIn();
  let gone = false;
  service.on("GET", "/auth/session", coach);
  service.on("GET", "/rooms", [room({ role: "edit", members: [] })]);
  service.on("POST", "/rooms/restore", () => {
    gone = false;
    return Response.json(room({ role: "edit", members: [] }));
  });
  service.on("GET", work("room-1"), () => gone ? Response.json({ detail: "This game is no longer shared." }, { status: 404 })
    : drawings()());
  openGame({ signedIn: "open", entry: `/library/games/${gameId}?room=room-1` });
  expect(await screen.findByText("read")).toBeVisible();
  for (const restarts of [1, 2]) {
    gone = true;
    await expect(getDrawings({ gameId, room: "room-1" })).resolves.toMatchObject({ document: { content: [] } });
    expect(service.called("POST", "/rooms/restore")).toHaveLength(restarts);
  }
});

it("takes the person out when a restart's room can't be opened again", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  window.localStorage.setItem("scouter:signed-in", "1");
  const service = standIn();
  service.on("GET", "/auth/session", coach);
  service.on("GET", "/rooms", [room({ role: "edit", members: [] })]);
  service.on("POST", "/rooms/restore", { detail: "You were taken out of this game." }, 403);
  service.on("GET", work("room-1"), { detail: "This game is no longer shared." }, 404);
  openGame({ signedIn: "open", entry: `/library/games/${gameId}?room=room-1` });
  expect(await screen.findByText("Library That game is no longer shared with you.")).toBeVisible();
  expect(service.called("POST", "/rooms/restore")).toHaveLength(1);
  expect(window.sessionStorage.getItem("scouter:rooms")).not.toContain("room-1");
});

it("sends someone signed out on the hosted site to sign in before a shared game", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  openGame({ signedIn: "open", entry: `/library/games/${gameId}?room=room-1` });
  const where = await screen.findByLabelText("Where");
  expect(JSON.parse(where.textContent!)).toMatchObject({
    path: "/sign-in", state: { returnTo: expect.stringContaining("room=room-1") },
  });
  expect(service.calls).toEqual([]);
});

it("treats no saved work in a room as no saved work, not as a lost game", async () => {
  const service = standIn();
  service.on("GET", "/rooms", [room()]);
  service.on("GET", work("room-1"), nothingSaved);
  openGame();
  expect(await screen.findByText("No saved work here yet.")).toBeVisible();
  await waitFor(() => expect(screen.getByText("room room-1 can edit")).toBeVisible());
});

it("restores only work from the invited copy, even when the guest has their own evaluation and drawings", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const guest = room({ id: "invited", role: "edit", members: [] });
  keepRoom(guest);
  const stamp = { schema_version: 1, updated_at: "2030-01-01T00:00:00Z" };
  await saveGameWork(gameId, "evaluation", { ...stamp, status: "In progress", content: { title: "Private", blocks: [] } });
  await saveGameWork(gameId, "drawings", { ...stamp, content: [] });
  const service = standIn();
  service.on("POST", "/rooms/restore", guest);
  await restoreKept(guest.id);
  expect(service.called("POST", "/rooms/restore")[0].body).toMatchObject({ evaluation: null, drawings: null });

  service.on("GET", work(guest.id), drawings());
  await getDrawings({ gameId, room: guest.id });
  await restoreKept(guest.id);
  expect(service.called("POST", "/rooms/restore")[1].body).toMatchObject({ evaluation: null, drawings: { content: [] } });
});

it.each(["list", "restore"])("keeps a shared address and retries a failed room %s", async step => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  const service = standIn();
  const guest = room({ role: "edit", members: [] });
  const busy = { detail: "Service temporarily busy." };
  if (step === "restore") {
    keepRoom(guest);
    service.on("GET", "/rooms", []);
    service.on("POST", "/rooms/restore", busy, 503);
  } else {
    service.on("GET", "/rooms", busy, 503);
  }
  const { user } = openGame({ entry: `/library/games/${gameId}?room=room-1` });
  const error = await screen.findByRole("alert");
  expect(error).toHaveTextContent(busy.detail);
  expect(error).toHaveClass("form-error");
  service.on("GET", "/rooms", [guest]);
  service.on("GET", work(guest.id), drawings());
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("read")).toBeVisible();
  expect(screen.getByText("room room-1 can edit")).toBeVisible();
});

it("turns to Can view when a save in someone else's game is refused, as the live connection would have said", async () => {
  const service = standIn();
  let role: "edit" | "view" = "edit";
  service.on("GET", "/rooms", () => Response.json([room({ role, members: [] })]));
  service.on("GET", work("room-1"), drawings());
  service.on("PUT", work("room-1"), { detail: "You can only view this game." }, 403);
  openGame();
  expect(await screen.findByText("read")).toBeVisible();
  expect(screen.getByText("room room-1 can edit")).toBeVisible();
  // Changed to Can view while the page could not hear it.
  role = "view";
  await expect(saveDrawings({ gameId, room: "room-1" }, { schema_version: 1, updated_at: "2030-01-01T00:00:00Z", content: [] }, '"1"'))
    .rejects.toThrow();
  expect(await screen.findByText("room room-1 can view")).toBeVisible();
  expect(screen.queryByText(/^Library/)).toBeNull();
});
