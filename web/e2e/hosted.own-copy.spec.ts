import { expect, test, type Browser, type Page } from "@playwright/test";
import { openEvaluation } from "./support/evaluation";
import { drawingTools, pickRound, roundLoaded } from "./support/roundPlayer";
import { assistant, drawArrow, drawn, notes, person, sharer, signInWith } from "./support/together";

// Work made in one copy of a game is only ever saved to that copy (docs/LIVE_SHARING.md): the person's own work and a
// shared game's are two copies of the same invented game. Each check shares as an owner of its own.
const game = "showmatch.1.ascent";

async function firstShare(owner: Page) {
  const email = `owner-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const made = await owner.request.post("/api/auth/create-account",
    { data: { email, password: sharer.password, name: "Practice Owner" } });
  expect(made.ok()).toBe(true);
  await owner.goto(`/library/games/${game}`);
  await roundLoaded(owner);
  await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await signInWith({ email, password: sharer.password }, owner);
  const pop = owner.getByRole("dialog", { name: "Share" });
  await expect(pop).toBeVisible();
  return pop;
}

async function together(browser: Browser, baseURL: string) {
  const [owner, guest] = [await person(browser, baseURL), await person(browser, baseURL)];
  const pop = await firstShare(owner);
  await pop.getByRole("textbox", { name: "Invite by email" }).fill(assistant.email);
  await owner.keyboard.press("Enter");
  await expect(pop.getByRole("status")).toContainText("Invite link copied");
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  await owner.keyboard.press("Escape");
  await guest.goto(link);
  await signInWith(assistant, guest);
  await roundLoaded(guest);
  const rooms: { id: string; game_id: string; role: string; members: { id: string; email: string }[] }[] =
    await (await owner.request.get("/api/rooms")).json();
  const room = rooms.find((shared) => shared.game_id === game && shared.role === "owner")!;
  return { owner, guest, pop, room };
}

/** Opens the game from the Library, in the same page, so the tab keeps the person's own work. */
async function fromLibrary(page: Page, roomId: string | null) {
  await page.getByRole("link", { name: "Library" }).first().click();
  const card = roomId ? page.locator(`a[href*="room=${roomId}"]`) : page.locator(`a[href="/library/games/${game}"]`);
  await card.first().click();
  await roundLoaded(page);
}

test("taken out while typing in a shared game, the person's own evaluation keeps their own words", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const { owner, guest, room } = await together(browser, baseURL!);
  await (await openEvaluation(owner)).getByRole("button", { name: "Text", exact: true }).click();
  await owner.keyboard.type("Shared plan");

  // The guest has an evaluation of their own on the same game, in this tab.
  await fromLibrary(guest, null);
  await (await openEvaluation(guest)).getByRole("button", { name: "Text", exact: true }).click();
  await guest.keyboard.type("Keep my own plan");
  await guest.waitForTimeout(1_000);

  // Back in the shared game, they type at the end of the note, and are taken out before the typing pause is over.
  await fromLibrary(guest, room.id);
  await openEvaluation(guest);
  await expect(notes(guest).last()).toHaveValue("Shared plan");
  await notes(guest).last().click();
  await guest.keyboard.press("End");
  const member = room.members.find(({ email }) => email === assistant.email)!;
  // On a slow machine the pause can end first. Their save then waits on its way until they are out.
  let release = () => {};
  const out = new Promise<void>(resolve => { release = resolve; });
  await guest.route(`**/rooms/${room.id}/evaluation`, async route => {
    if (route.request().method() === "PUT") await out;
    await route.continue();
  });
  await guest.keyboard.type(" - wait until 20s");
  const removed = await owner.request.delete(`/api/rooms/${room.id}/members/${member.id}`);
  expect(removed.ok()).toBe(true);
  release();
  await expect(guest.getByText("That game is no longer shared with you.")).toBeVisible();
  await guest.waitForTimeout(1_000);

  // Their own card still holds their own plan.
  await guest.locator(`a[href="/library/games/${game}"]`).first().click();
  await roundLoaded(guest);
  await openEvaluation(guest);
  await expect(notes(guest)).toHaveCount(1);
  await expect(notes(guest).last()).toHaveValue("Keep my own plan");
  await expect(notes(owner).last()).toHaveValue("Shared plan");
});

test("an arrow refused as Can view gives way to the saved drawings, says so, and is never sent later", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const { owner, guest, pop } = await together(browser, baseURL!);
  await pickRound(owner, 1);
  await pickRound(guest, 1);
  const before = await drawn(guest).count();

  // The guest's save is held on its way until they can only view, so the service refuses it.
  let release = () => {};
  const changed = new Promise<void>(resolve => { release = resolve; });
  await guest.route(/\/drawings$/, async route => {
    if (route.request().method() === "PUT") await changed;
    await route.continue();
  });
  await drawArrow(guest, [.3, .6], [.45, .7]);
  await expect(drawn(guest)).toHaveCount(before + 1);
  await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
  const access = pop.getByRole("combobox", { name: "Access for Practice Assistant" });
  await access.selectOption("view");
  await expect(drawingTools(guest)).toHaveCount(0);
  release();
  await expect(guest.getByRole("alert")).toHaveText("Not saved: you can only view now.");
  await expect(drawn(guest)).toHaveCount(before);
  await guest.unroute(/\/drawings$/);

  // The others' drawings still reach them.
  await owner.keyboard.press("Escape");
  await drawArrow(owner, [.4, .4], [.55, .55]);
  await expect(drawn(guest)).toHaveCount(before + 1);

  // Can edit again: the next arrow saves only itself.
  await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await access.selectOption("edit");
  await owner.keyboard.press("Escape");
  await expect(guest.getByRole("alert")).toHaveCount(0);
  await drawArrow(guest, [.5, .3], [.6, .45]);
  await expect(drawn(owner)).toHaveCount(before + 2);
  await guest.waitForTimeout(1_000);
  await owner.reload();
  await roundLoaded(owner);
  await pickRound(owner, 1);
  await expect(drawn(owner)).toHaveCount(before + 2);
  await expect(drawn(guest)).toHaveCount(before + 2);
});

test("edits made during the first invite move into the shared game", async ({ page }) => {
  const pop = await firstShare(page);
  const field = pop.getByRole("textbox", { name: "Invite by email" });
  await page.keyboard.press("Escape");
  const title = (await openEvaluation(page)).getByRole("textbox", { name: "Title", exact: true });
  await title.fill("Original plan");
  await page.waitForTimeout(800); // Past the typing pause.

  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/rooms", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  const sharing = page.waitForRequest(r => r.url().endsWith("/rooms") && r.method() === "POST");
  await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await field.fill(assistant.email);
  await field.press("Enter");
  expect((await sharing).postDataJSON().evaluation.content.title).toBe("Original plan");
  await page.keyboard.press("Escape");
  await title.fill("Updated plan");
  await drawArrow(page, [.3, .6], [.45, .7]);
  await page.waitForTimeout(800);
  release();
  await expect.poll(async () => {
    const [room] = await (await page.request.get("/api/rooms")).json();
    const read = async (kind: string) => (await page.request.get(`/api/rooms/${room.id}/${kind}`)).json();
    return [(await read("evaluation")).content.title, (await read("drawings")).content?.length];
  }).toEqual(["Updated plan", 1]);
  await expect(title).toHaveValue("Updated plan");
  await expect(drawn(page)).toHaveCount(1);
});

test("the owner's card and evaluation filter use the status locked by an editor", async ({ browser, baseURL }) => {
  const { owner, guest } = await together(browser, baseURL!);
  const evaluation = await openEvaluation(guest);
  await evaluation.getByRole("textbox", { name: "Title", exact: true }).fill("Shared plan");
  const saved = guest.waitForResponse(r => r.url().endsWith("/evaluation") && r.request().method() === "PUT"
    && r.request().postDataJSON().status === "Done" && r.ok());
  await evaluation.getByRole("button", { name: "Lock in", exact: true }).click();
  await saved;
  await owner.getByRole("link", { name: "Library" }).first().click();
  const card = owner.locator(`a[href="/library/games/${game}"]`);
  await expect(card).toHaveAccessibleName(/Locked in/);
  await owner.goto("/library?evaluation=Done");
  await expect(card).toHaveAccessibleName(/Locked in/);
  await owner.goto("/library?evaluation=Not+started");
  await expect(owner.getByRole("link", { name: /Ascent/ }).first()).toBeVisible();
  await expect(card).toHaveCount(0);
});
