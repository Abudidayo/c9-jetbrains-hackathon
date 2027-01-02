import { expect, test, type Browser, type Page } from "@playwright/test";
import { drawingTools, expectRound, pickRound, roundLoaded } from "./support/roundPlayer";
import { assistant, drawArrow, drawn, person, sharer, signInWith } from "./support/together";

// Drawing together in one shared game on the hosted site (docs/LIVE_SHARING.md). Each check shares as an owner of its
// own, so its room is never the one the other checks with two people share.
const game = "showmatch.1.ascent";
const notSaved = (page: Page) => page.getByText("Drawings not saved");
/** Pictures of the guest's screen along the way, when a folder is named. */
const shot = async (page: Page, name: string) => {
  if (process.env.E2E_TOGETHER_SHOTS) await page.screenshot({ path: `${process.env.E2E_TOGETHER_SHOTS}/drawings-${name}.png` });
};

async function together(browser: Browser, baseURL: string) {
  const [owner, guest] = [await person(browser, baseURL), await person(browser, baseURL)];
  const email = `owner-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const made = await owner.request.post("/api/auth/create-account",
    { data: { email, password: sharer.password, name: "Practice Owner" } });
  expect(made.ok()).toBe(true);
  await owner.goto(`/library/games/${game}`);
  await roundLoaded(owner);
  await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await signInWith({ email, password: sharer.password }, owner);
  const pop = owner.getByRole("dialog", { name: "Share" });
  await pop.getByRole("textbox", { name: "Invite by email" }).fill(assistant.email);
  await owner.keyboard.press("Enter");
  await expect(pop.getByRole("status")).toContainText("Invite link copied");
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  await owner.keyboard.press("Escape");
  await guest.goto(link);
  await signInWith(assistant, guest);
  await roundLoaded(guest);
  await pickRound(owner, 1);
  await pickRound(guest, 1);
  return { owner, guest };
}

/** A point on the map board, as parts of its width and height. */
async function at(page: Page, [x, y]: [number, number]) {
  const board = (await page.locator(".review-map .map-board").boundingBox())!;
  return { x: board.x + board.width * x, y: board.y + board.height * y };
}

async function tool(page: Page, name: string) {
  await drawingTools(page).getByRole("button", { name, exact: true }).click();
}

/** The middle of the one drawing on the map, as parts of the board. */
async function middleOf(page: Page) {
  const [board, mark] = [
    (await page.locator(".review-map .map-board").boundingBox())!, (await drawn(page).first().boundingBox())!,
  ];
  return [(mark.x + mark.width / 2 - board.x) / board.width, (mark.y + mark.height / 2 - board.y) / board.height];
}

test("drawings made while one person's saves fail reach both once they are back", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const { owner, guest } = await together(browser, baseURL!);
  const before = await drawn(guest).count();

  // The guest's requests fail, while the live connection stays up. Both draw.
  await guest.context().setOffline(true);
  await drawArrow(owner, [.4, .4], [.55, .55]);
  await drawArrow(guest, [.3, .6], [.45, .7]);
  // A reload would lose the arrow, so nobody is told to.
  await expect(notSaved(guest)).toHaveText("Drawings not saved. Could not reach Team Scouter. Keep this page open.");
  await shot(guest, "1-not-saved");

  // Back online, both have both arrows, and the guest's is saved.
  await guest.context().setOffline(false);
  await expect(notSaved(guest)).toHaveCount(0, { timeout: 12_000 });
  await expect(drawn(guest)).toHaveCount(before + 2);
  await expect(drawn(owner)).toHaveCount(before + 2);
  await shot(guest, "2-saved");
  await guest.reload();
  await roundLoaded(guest);
  await pickRound(guest, 1);
  await expect(drawn(guest)).toHaveCount(before + 2);
  // By now the owner's screen shows only saved drawings, not the guest's arrow as it was let go.
  await expect(drawn(owner)).toHaveCount(before + 2);
});

test("a drawing someone is carrying is erased where the others see it", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const { owner, guest } = await together(browser, baseURL!);
  const before = await drawn(guest).count();
  expect(before).toBe(0);
  await drawArrow(owner, [.4, .4], [.55, .55]);
  await expect(drawn(guest)).toHaveCount(1);

  // The owner picks the arrow up and carries it away, without letting go. The guest sees it move.
  await tool(owner, "Move");
  const grip = await at(owner, [.475, .475]);
  await owner.mouse.move(grip.x, grip.y);
  await owner.mouse.down();
  const away = await at(owner, [.475, .2]);
  await owner.mouse.move(away.x, away.y, { steps: 8 });
  await expect.poll(async () => (await middleOf(guest))[1]).toBeLessThan(.3);
  await shot(guest, "3-carried");

  // A swipe over the empty spot it came from takes nothing.
  await tool(guest, "Erase");
  const swipe = async (y: number) => {
    const [from, to] = [await at(guest, [.3, y]), await at(guest, [.65, y])];
    await guest.mouse.move(from.x, from.y);
    await guest.mouse.down();
    await guest.mouse.move(to.x, to.y, { steps: 12 });
    await guest.mouse.up();
  };
  await swipe(.475);
  await expect(drawn(guest)).toHaveCount(1);
  await expect(drawingTools(guest).getByRole("button", { name: "Undo" })).toBeDisabled();
  // A swipe over it where it is now erases it, on both screens, while the owner still holds it.
  await swipe(.2);
  await expect(drawn(guest)).toHaveCount(0);
  await expect(drawn(owner)).toHaveCount(0);
  await shot(guest, "4-erased");

  // Letting go leaves no ghost and brings nothing back.
  await owner.mouse.move(away.x + 20, away.y + 20, { steps: 2 });
  await owner.mouse.up();
  await owner.waitForTimeout(5_000);
  await expect(drawn(guest)).toHaveCount(0);
  await expect(drawn(owner)).toHaveCount(0);

  // The guest's Undo brings it back where it was before it was picked up, for both.
  await drawingTools(guest).getByRole("button", { name: "Undo" }).click();
  await expect(drawn(owner)).toHaveCount(1);
  for (const page of [guest, owner]) await expect.poll(async () => (await middleOf(page))[1]).toBeGreaterThan(.4);
  // The owner's Undo leaves what the guest brought back, as with any change of someone else's, and makes no double.
  await drawingTools(owner).getByRole("button", { name: "Undo" }).click();
  await owner.waitForTimeout(1_000);
  for (const page of [guest, owner]) await expect(drawn(page)).toHaveCount(1);
  await guest.reload();
  await roundLoaded(guest);
  await pickRound(guest, 1);
  await expect(drawn(guest)).toHaveCount(1);
});

test("a drag across a round change stays on the round where it began", async ({ browser, baseURL }) => {
  const { owner, guest } = await together(browser, baseURL!);
  await guest.locator(".live-people button").click();
  await expect(guest.locator(".live-frame")).toBeVisible();
  await tool(guest, "Arrow");
  const start = await at(guest, [.3, .3]);
  const end = await at(guest, [.6, .6]);
  await guest.mouse.move(start.x, start.y);
  await guest.mouse.down();
  await guest.mouse.move(end.x, end.y);
  await expect(drawn(owner)).toHaveCount(1);
  await pickRound(owner, 2);
  await expectRound(guest, 2);
  await guest.mouse.move(end.x + 20, end.y);
  await expect(drawn(guest)).toHaveCount(0);
  await guest.mouse.up();
  await expect(drawn(guest)).toHaveCount(0);
  await expect(drawingTools(guest).getByRole("button", { name: "Undo" })).toBeDisabled();
  await pickRound(owner, 1);
  await expectRound(guest, 1);
  await expect(drawn(guest)).toHaveCount(1);
  await drawingTools(guest).getByRole("button", { name: "Undo" }).click();
  await expect(drawn(guest)).toHaveCount(0);
});
