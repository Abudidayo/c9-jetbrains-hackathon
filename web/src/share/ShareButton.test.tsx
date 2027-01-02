import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetRestores } from "./roomStore";
import { coach, drawings, gameId, member, room, standIn } from "./data.testing";
import { openGame } from "./share.testing";

const guest = member({ id: "m-guest", email: "guest@example.test" });
const link = (id: string) => `https://scouter.example.test/invite#token-${id}`;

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
  vi.restoreAllMocks();
});

/** A game nobody shared yet, on the coach's own service, with the pop-up open. */
async function openShare(rooms = [] as ReturnType<typeof room>[]) {
  const service = standIn();
  service.on("GET", "/rooms", rooms);
  service.on("GET", `/work/games/${gameId}/drawings`, drawings());
  service.on("GET", "/rooms/room-1/drawings", drawings());
  const opened = openGame();
  await opened.user.click(await screen.findByRole("button", { name: "Share" }));
  const pop = await screen.findByRole("dialog", { name: "Share" });
  const field = within(pop).getByRole("textbox", { name: "Invite by email" });
  await waitFor(() => expect(field).toHaveFocus());
  return { ...opened, service, pop, field };
}

it("shares the game on the first invite, shows the person at once, and is ready for the next", async () => {
  let answer: (response: Response) => void = () => {};
  const { user, service, pop, field } = await openShare();
  service.on("POST", "/rooms", room());
  service.on("POST", "/rooms/room-1/members", () => new Promise((resolve) => { answer = resolve; }));
  await user.type(field, "guest@example.test{Enter}");
  // Before the service answers.
  const row = within(pop).getByRole("listitem");
  expect(row).toHaveTextContent("guest@example.test");
  expect(row).toHaveTextContent("Invited");
  expect(field).toHaveValue("");
  expect(field).toHaveFocus();
  answer(Response.json({ member: guest, link: link("guest"), sent: true }));
  await waitFor(() => expect(within(pop).getByRole("combobox", { name: "Access for guest@example.test" })).toBeEnabled());
  expect(service.called("POST", "/rooms")).toEqual([expect.objectContaining({ body: { game_id: gameId, evaluation: null, drawings: null } })]);
  expect(service.called("POST", "/rooms/room-1/members")).toEqual([expect.objectContaining({ body: { email: "guest@example.test", role: "edit", keep: true } })]);
  expect(screen.getByText("room room-1 can edit")).toBeVisible();
  expect(within(pop).getByRole("status")).toBeEmptyDOMElement();
});

it("invites with Can view when chosen", async () => {
  const { user, service, pop, field } = await openShare([room()]);
  service.on("POST", "/rooms/room-1/members", { member: { ...guest, role: "view" }, link: link("guest"), sent: true });
  await user.selectOptions(within(pop).getByRole("combobox", { name: "Access" }), "Can view");
  await user.type(field, "guest@example.test{Enter}");
  await waitFor(() => expect(within(pop).getByRole("combobox", { name: "Access for guest@example.test" })).toHaveValue("view"));
  expect(service.called("POST", "/rooms/room-1/members")[0].body).toEqual({ email: "guest@example.test", role: "view" });
  expect(service.called("POST", "/rooms")).toEqual([]);
});

it("copies the link when no email went out", async () => {
  const { user, service, pop, field } = await openShare([room()]);
  service.on("POST", "/rooms/room-1/members", { member: guest, link: link("guest"), sent: false });
  await user.type(field, "guest@example.test{Enter}");
  expect(await within(pop).findByRole("status")).toHaveTextContent(/^Invite link copied$/);
  expect(await navigator.clipboard.readText()).toBe(link("guest"));
});

it("shows the link to copy by hand when the browser can't copy it", async () => {
  const { user, service, pop, field } = await openShare([room()]);
  service.on("POST", "/rooms/room-1/members", { member: guest, link: link("guest"), sent: false });
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
  await user.type(field, "guest@example.test{Enter}");
  const byHand = await within(pop).findByRole("textbox", { name: "Invite link" });
  expect(byHand).toHaveValue(link("guest"));
  expect(byHand).toHaveFocus();
  expect(within(pop).getByRole("alert")).toHaveTextContent("Couldn't copy. Copy it from here:");
});

it("leaves the next address alone when an earlier invite is refused late", async () => {
  let refuse: (response: Response) => void = () => {};
  const { user, service, pop, field } = await openShare([room()]);
  service.on("POST", "/rooms/room-1/members", () => new Promise((resolve) => { refuse = resolve; }));
  await user.type(field, "first@example.test{Enter}");
  await user.type(field, "second@example.test");
  await waitFor(() => expect(service.called("POST", "/rooms/room-1/members")).toHaveLength(1));
  refuse(Response.json({ detail: "Wait a minute before sending this again." }, { status: 429 }));
  expect(await within(pop).findByRole("alert")).toHaveTextContent("first@example.test: Wait a minute before sending this again.");
  expect(field).toHaveValue("second@example.test");
  expect(field).not.toHaveAttribute("aria-invalid");
});

it("names the letter an address can't have", async () => {
  const { user, service, pop, field } = await openShare([room()]);
  await user.type(field, "josé@example.test{Enter}");
  expect(within(pop).getByRole("alert")).toHaveTextContent(`An email address here can't have "é" in it.`);
  expect(field).toHaveAttribute("aria-invalid", "true");
  expect(service.called("POST", "/rooms/room-1/members")).toEqual([]);
});

it("says a link made on the coach's own computer opens only there", async () => {
  const { user, service, pop, field } = await openShare([room()]);
  service.on("POST", "/rooms/room-1/members", { member: guest, link: "http://localhost:5173/invite#token", sent: false });
  await user.type(field, "guest@example.test{Enter}");
  expect(await within(pop).findByRole("status")).toHaveTextContent("Invite link copied. It opens on this computer only");
});

it("says what is wrong with an address in red at the field, and sends nothing", async () => {
  const { user, service, pop, field } = await openShare([room()]);
  await user.type(field, "not an address{Enter}");
  expect(within(pop).getByRole("alert")).toHaveTextContent("Check the email address.");
  expect(field).toHaveAttribute("aria-invalid", "true");
  expect(field).toHaveAccessibleDescription("Check the email address.");
  await user.clear(field);
  expect(field).not.toHaveAttribute("aria-invalid");
  await user.type(field, `${coach.email.toUpperCase()}{Enter}`);
  expect(within(pop).getByRole("alert")).toHaveTextContent("That's your own email.");
  expect(service.called("POST", "/rooms/room-1/members")).toEqual([]);
});

it("takes an invite back off the list when the service refuses it, and keeps the address", async () => {
  const { user, service, pop, field } = await openShare([room()]);
  service.on("POST", "/rooms/room-1/members", { detail: "You can invite up to 20 people to a game." }, 429);
  await user.type(field, "guest@example.test{Enter}");
  expect(await within(pop).findByRole("alert")).toHaveTextContent("You can invite up to 20 people to a game.");
  expect(within(pop).queryByRole("listitem")).toBeNull();
  expect(field).toHaveValue("guest@example.test");
  expect(field).toHaveAttribute("aria-invalid", "true");
  expect(field).toHaveFocus();
});

it("sends an invite again to someone already invited", async () => {
  const { user, service, pop, field } = await openShare([room({ members: [...room().members, guest] })]);
  service.on("POST", "/rooms/room-1/members", { member: guest, link: link("guest"), sent: true });
  expect(within(pop).getAllByRole("listitem")).toHaveLength(1);
  await user.type(field, "Guest@Example.test{Enter}");
  expect(await within(pop).findByRole("status")).toHaveTextContent("Invite sent again");
  expect(within(pop).getAllByRole("listitem")).toHaveLength(1);
  expect(service.called("POST", "/rooms/room-1/members")[0].body).toEqual({ email: "Guest@Example.test", role: "edit", keep: true });
});

it("lists the people with their name once they joined, and the owner not at all", async () => {
  const joined = member({ id: "m-joined", email: "joined@example.test", name: "Invented Analyst", joined: true, role: "view" });
  const { pop } = await openShare([room({ members: [...room().members, joined, guest] })]);
  const [first, second] = within(pop).getAllByRole("listitem");
  expect(first).toHaveTextContent("Invented Analyst");
  expect(first).not.toHaveTextContent("Invited");
  expect(within(first).queryByRole("button", { name: /Copy invite link/ })).toBeNull();
  expect(second).toHaveTextContent("guest@example.test");
  expect(second).toHaveTextContent("Invited");
  expect(within(pop).queryByText(coach.name)).toBeNull();
});

it("changes what someone may do at once, and changes it back when the service refuses", async () => {
  const { user, service, pop } = await openShare([room({ members: [...room().members, guest] })]);
  let refuse = false;
  service.on("PATCH", "/rooms/room-1/members/m-guest", () => refuse
    ? Response.json({ detail: "Only the owner can change this." }, { status: 403 })
    : Response.json(room({ members: [...room().members, { ...guest, role: "view" }] })));
  const access = within(pop).getByRole("combobox", { name: "Access for guest@example.test" });
  await user.selectOptions(access, "Can view");
  expect(access).toHaveValue("view");
  await waitFor(() => expect(service.called("PATCH", "/rooms/room-1/members/m-guest")).toHaveLength(1));
  refuse = true;
  await user.selectOptions(access, "Can edit");
  expect(await within(pop).findByRole("alert")).toHaveTextContent("Only the owner can change this.");
  expect(access).toHaveValue("view");
  expect(access).toHaveAttribute("aria-invalid", "true");
});

it("removes someone at once, and puts them back when the service refuses", async () => {
  const other = member({ id: "m-other", email: "other@example.test" });
  const { user, service, pop, field } = await openShare([room({ members: [...room().members, guest, other] })]);
  let refuse = true;
  service.on("DELETE", "/rooms/room-1/members/m-guest", () => refuse
    ? Response.json({ detail: "Could not remove them." }, { status: 503 })
    : Response.json(room({ members: [...room().members, other] })));
  service.on("DELETE", "/rooms/room-1/members/m-other", room({ members: room().members }));
  await user.click(within(pop).getByRole("button", { name: "Remove guest@example.test" }));
  expect(await within(pop).findByRole("alert")).toHaveTextContent("Could not remove them.");
  // Their access is not at fault, so it isn't marked.
  expect(within(pop).getByRole("combobox", { name: "Access for guest@example.test" })).not.toHaveAttribute("aria-invalid");
  expect(within(pop).getAllByRole("listitem")[0]).toHaveTextContent("guest@example.test");
  refuse = false;
  await user.click(within(pop).getByRole("button", { name: "Remove guest@example.test" }));
  await waitFor(() => expect(within(pop).getAllByRole("listitem")).toHaveLength(1));
  // The focus moves on to the next person, then back to the field.
  expect(within(pop).getByRole("button", { name: "Remove other@example.test" })).toHaveFocus();
  await user.click(within(pop).getByRole("button", { name: "Remove other@example.test" }));
  await waitFor(() => expect(within(pop).queryByRole("listitem")).toBeNull());
  expect(field).toHaveFocus();
});

it("copies a person's invite link again without sending it again", async () => {
  const { user, service, pop, field } = await openShare([room()]);
  service.on("POST", "/rooms/room-1/members", { member: guest, link: link("again"), sent: true });
  await user.type(field, "guest@example.test{Enter}");
  const copy = await within(pop).findByRole("button", { name: "Copy invite link for guest@example.test" });
  await waitFor(() => expect(copy).toBeEnabled());
  await user.click(copy);
  expect(await within(pop).findByRole("status")).toHaveTextContent("Invite link copied");
  expect(await navigator.clipboard.readText()).toBe(link("again"));
  expect(service.called("POST", "/rooms/room-1/members")).toHaveLength(1);
});

it("shows someone by name, no longer as invited, once they join while the list is open", async () => {
  const { pop } = await openShare([room({ members: [guest] })]);
  expect(within(pop).getByRole("listitem")).toHaveTextContent("Invited");
  // Heard from the service, not pressed: a press outside would close the list.
  fireEvent.click(screen.getByRole("button", { name: "Guest joins" }));
  await waitFor(() => expect(within(pop).getByRole("listitem")).toHaveTextContent("Invented Guest"));
  expect(within(pop).getByRole("listitem")).not.toHaveTextContent("Invited");
});

it("follows what the owner's other window changes, while open and when opened again", async () => {
  const { user, pop } = await openShare([room({ members: [...room().members, guest] })]);
  fireEvent.click(screen.getByRole("button", { name: "Other window changes the list" }));
  await waitFor(() => expect(within(pop).getByRole("combobox", { name: "Access for guest@example.test" })).toHaveValue("view"));
  expect(within(pop).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    expect.stringContaining("guest@example.test"), expect.stringContaining("new@example.test"),
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Other window removes everyone" }));
  await waitFor(() => expect(within(pop).queryByRole("listitem")).toBeNull());
  await user.click(screen.getByRole("button", { name: "Share" }));
  fireEvent.click(screen.getByRole("button", { name: "Other window changes the list" }));
  await user.click(screen.getByRole("button", { name: "Share" }));
  const again = await screen.findByRole("dialog", { name: "Share" });
  expect(within(again).getByRole("listitem")).toHaveTextContent("new@example.test");
});

it("sends an invite again with the access picked, never the one the list showed", async () => {
  // The list still says Can edit, as another window made them a viewer meanwhile.
  const { user, service, pop, field } = await openShare([room({ members: [...room().members, guest] })]);
  service.on("POST", "/rooms/room-1/members", { member: { ...guest, role: "view" }, link: link("guest"), sent: true });
  await user.selectOptions(within(pop).getByRole("combobox", { name: "Access" }), "Can view");
  await user.type(field, "guest@example.test{Enter}");
  expect(await within(pop).findByRole("status")).toHaveTextContent("Invite sent again");
  expect(service.called("POST", "/rooms/room-1/members")[0].body).toEqual({ email: "guest@example.test", role: "view" });
  expect(within(pop).getByRole("combobox", { name: "Access for guest@example.test" })).toHaveValue("view");
  expect(within(pop).getAllByRole("listitem")).toHaveLength(1);
});

it("sends an invite again without changing the access when none was picked", async () => {
  const viewer = { ...guest, role: "view" as const };
  const { user, service, pop, field } = await openShare([room({ members: [...room().members, viewer] })]);
  service.on("POST", "/rooms/room-1/members", { member: viewer, link: link("guest"), sent: true });
  // The choice beside the address says what the invite will give.
  const access = within(pop).getByRole("combobox", { name: "Access" });
  expect(access).toHaveValue("edit");
  await user.type(field, "guest@example.test");
  expect(access).toHaveValue("view");
  await user.type(field, "{Enter}");
  expect(await within(pop).findByRole("status")).toHaveTextContent("Invite sent again");
  expect(service.called("POST", "/rooms/room-1/members")[0].body).toEqual({ email: "guest@example.test", role: "view", keep: true });
});

it("gets the link of an earlier invite without sending another email", async () => {
  // Nobody this page invited itself, so it has no link for them.
  const earlier = { ...guest, id: "m-earlier" };
  const { user, service, pop } = await openShare([room({ members: [earlier] })]);
  service.on("POST", "/rooms/room-1/members", { member: earlier, link: link("earlier"), sent: false });
  await user.click(await within(pop).findByRole("button", { name: "Copy invite link for guest@example.test" }));
  await waitFor(() => expect(within(pop).getByRole("status")).toHaveTextContent("Invite link copied"));
  expect(await navigator.clipboard.readText()).toBe(link("earlier"));
  expect(service.called("POST", "/rooms/room-1/members")).toEqual([expect.objectContaining({
    body: { email: "guest@example.test", role: guest.role, keep: true, send: false },
  })]);
});

it("closes on Escape and gives the focus back to Share", async () => {
  const { user } = await openShare();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Share" })).toBeNull();
  expect(screen.getByRole("button", { name: "Share" })).toHaveFocus();
  expect(screen.getByRole("button", { name: "Share" })).toHaveAttribute("aria-expanded", "false");
});

it("is for the owner only in a shared game", async () => {
  const service = standIn();
  service.on("GET", "/rooms", [room({ role: "edit", owner: "Invented Owner", members: [] })]);
  service.on("GET", "/rooms/room-1/drawings", drawings());
  openGame();
  expect(await screen.findByText("read")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
});

it("goes to sign in first on the hosted site, keeping the round, the moment and what the page had", async () => {
  vi.stubEnv("VITE_SCOUTER_HOSTED", "1");
  standIn();
  const { user } = openGame({ signedIn: "open", entry: { pathname: `/library/games/${gameId}`, state: { ask: true } } });
  await user.click(await screen.findByRole("button", { name: "Share" }));
  const where = JSON.parse((await screen.findByLabelText("Where")).textContent!);
  expect(where).toEqual({
    path: "/sign-in", search: "",
    state: { returnTo: `/library/games/${gameId}?round=7&seconds=42.3`, returnState: { ask: true, share: true } },
  });
});

it("opens the pop-up on coming back from signing in, once", async () => {
  const service = standIn();
  service.on("GET", "/rooms", []);
  service.on("GET", `/work/games/${gameId}/drawings`, drawings());
  openGame({ entry: { pathname: `/library/games/${gameId}`, search: "?round=7&seconds=42.3", state: { share: true } } });
  const pop = await screen.findByRole("dialog", { name: "Share" });
  await waitFor(() => expect(within(pop).getByRole("textbox", { name: "Invite by email" })).toHaveFocus());
});

it.each(["role", "remove", "invite"])("ignores an older role reply after a confirmed %s", async next => {
  const editor = room({ members: [...room().members, guest] });
  const { user, service, pop, field } = await openShare([editor]);
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const path = "/rooms/room-1/members/m-guest";
  service.on("PATCH", path, async () => {
    await held;
    return Response.json(room({ members: [...room().members, { ...guest, role: "view" }] }));
  });
  const access = () => within(pop).queryByRole("combobox", { name: "Access for guest@example.test" });
  await user.selectOptions(access()!, "Can view");
  if (next === "role") {
    service.on("PATCH", path, editor);
    await user.selectOptions(access()!, "Can edit");
  } else if (next === "remove") {
    service.on("DELETE", path, room());
    await user.click(within(pop).getByRole("button", { name: "Remove guest@example.test" }));
  } else {
    service.on("POST", "/rooms/room-1/members", { member: guest, link: link("again"), sent: true });
    await user.type(field, "guest@example.test{Enter}");
    await waitFor(() => expect(within(pop).getByRole("status")).toHaveTextContent("Invite sent again"));
  }
  await act(async () => release());
  if (next === "remove") expect(access()).toBeNull();
  else expect(access()).toHaveValue("edit");
});

it("keeps a new invite when the earlier removal answers last", async () => {
  const { user, service, pop, field } = await openShare([room({ members: [...room().members, guest] })]);
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  service.on("DELETE", "/rooms/room-1/members/m-guest", async () => {
    await held;
    return Response.json(room());
  });
  await user.click(within(pop).getByRole("button", { name: "Remove guest@example.test" }));
  const invited = { ...guest, id: "new-invite" };
  service.on("POST", "/rooms/room-1/members", { member: invited, link: link("new"), sent: true });
  await user.type(field, "guest@example.test{Enter}");
  await within(pop).findByRole("combobox", { name: "Access for guest@example.test" });
  await act(async () => release());
  expect(within(pop).getByRole("combobox", { name: "Access for guest@example.test" })).toHaveValue("edit");
});
