import { expect, test, type Browser, type Page } from "@playwright/test";
import { evaluationPage, evaluationPanel, openEvaluation, turnOnNoteBar } from "./evaluation";
import { drawingTools, expectRound, openRounds, pickRound, roundLoaded } from "./roundPlayer";
import { coach } from "./session";

export const sharer = { email: "owner@example.test", password: coach.password };
export const assistant = { email: "assistant@example.test", password: coach.password };
/** Pictures of both screens along the way, when a folder is named. */
const shotsIn = process.env.E2E_TOGETHER_SHOTS;

export async function person(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  return context.newPage();
}

export async function signInWith({ email, password }: typeof assistant, page: Page) {
  if (await page.getByLabel("Email").inputValue() !== email) await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.keyboard.press("Enter");
}

/** Makes an account for one check alone: the stand-in for Auth0 takes any. Nobody has invited this person anywhere. */
export async function newPerson(page: Page, name: string) {
  const account = { email: `person-${crypto.randomUUID().slice(0, 8)}@example.test`, password: coach.password };
  const made = await page.request.post("/api/auth/create-account", { data: { ...account, name } });
  expect(made.ok()).toBe(true);
  // On the coach's own service a new account is signed in at once.
  await page.context().clearCookies();
  return account;
}

/** Signs out on a page that stays open, as the hosted site's do. The button says "Signing out..." until it is done. */
export async function signOutHere(page: Page) {
  const button = page.getByRole("banner").getByRole("button", { name: /^Sign(ing)? out/ });
  await button.click();
  await expect(button).toHaveCount(0);
}

export const bubble = (page: Page, name: string) =>
  page.getByRole("group", { name: "People here" }).getByRole("button", { name: new RegExp(name) });
/** The same person's bubble on the round player, and the page's own handle there. */
const onPlayer = (page: Page, name: string) =>
  page.getByRole("group", { name: "People in this round" }).getByRole("button", { name: new RegExp(name) });
export const notes = (page: Page) => evaluationPage(page).locator(".evaluation-block textarea");
export const drawn = (page: Page) => page.locator(".review-map .coach-drawings > g:not(.draw-aim)");

/** Draws an arrow on the map, from and to parts of it. */
export async function drawArrow(page: Page, from: [number, number], to: [number, number]) {
  await drawingTools(page).getByRole("button", { name: "Arrow", exact: true }).click();
  const board = (await page.locator(".review-map .map-board").boundingBox())!;
  await page.mouse.move(board.x + board.width * from[0], board.y + board.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(board.x + board.width * to[0], board.y + board.height * to[1], { steps: 8 });
  await page.mouse.up();
}

/**
 * Two people in two browsers on the real service, as the coach sees it (docs/LIVE_SHARING.md): share by email, open the
 * link, sign in, see each other, draw on separate rounds, take control, change to Can view, and take out.
 */
export function workTogetherTest(gameId: string, { hosted }: { hosted: boolean }) {
  test("two people share a game, draw on their own rounds and take control of each other", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const [owner, guest] = [await person(browser, baseURL!), await person(browser, baseURL!)];
    const faults: string[] = [];
    for (const page of [owner, guest]) page.on("pageerror", (error) => faults.push(error.message));
    const shot = async (name: string) => {
      if (!shotsIn) return;
      const site = hosted ? "hosted" : "local";
      await owner.screenshot({ path: `${shotsIn}/${site}-${name}-owner.png` });
      await guest.screenshot({ path: `${shotsIn}/${site}-${name}-guest.png` });
    };

    // The owner shares from the open game. On the hosted site they sign in first, and come back to the same game.
    if (!hosted) {
      await owner.goto("/sign-in");
      await signInWith(sharer, owner);
      await expect(owner).not.toHaveURL(/sign-in/);
    }
    await owner.goto(`/library/games/${gameId}`);
    await roundLoaded(owner);
    await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
    if (hosted) await signInWith(sharer, owner);
    const pop = owner.getByRole("dialog", { name: "Share" });
    await expect(pop.getByRole("textbox", { name: "Invite by email" })).toBeFocused();
    await owner.keyboard.type(assistant.email);
    await owner.keyboard.press("Enter");
    await expect(pop.getByRole("status")).toContainText("Invite link copied");
    const link = await owner.evaluate(() => navigator.clipboard.readText());
    await owner.keyboard.press("Escape");

    // The link asks the invited person to sign in, and puts them straight into the game.
    await guest.goto(link);
    await expect(guest.getByRole("heading", { name: "Practice Owner invited you to a game" })).toBeVisible();
    await expect(guest.getByLabel("Email")).toHaveValue(assistant.email);
    await signInWith(assistant, guest);
    await roundLoaded(guest);
    expect(guest.url()).not.toContain("#");

    // Each sees the other's bubble. Only the owner invites people.
    await expect(bubble(owner, "Practice Assistant")).toBeVisible();
    await expect(bubble(guest, "Practice Owner")).toBeVisible();
    await expect(guest.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);

    // On the same round, the cursor and the drawing show on the other screen.
    await pickRound(owner, 1);
    await pickRound(guest, 1);
    const before = await drawn(guest).count();
    await drawArrow(owner, [.4, .4], [.55, .55]);
    await expect(drawn(guest)).toHaveCount(before + 1);
    await expect(guest.locator(".live-cursor")).toBeVisible();
    // Each is on the other's round player, beside the page's own handle and never under it.
    for (const [page, name] of [[owner, "Practice Assistant"], [guest, "Practice Owner"]] as const) {
      await expect(onPlayer(page, name)).toBeVisible();
      const [them, handle] = [(await onPlayer(page, name).boundingBox())!, (await page.locator(".round-player-handle").boundingBox())!];
      expect(them.x >= handle.x + handle.width || them.x + them.width <= handle.x, "a bubble under the handle").toBe(true);
    }
    await shot("1-same-round");

    // On another round each works alone: the guest's drawing stays on round 2.
    await pickRound(guest, 2);
    await expect(drawn(guest)).toHaveCount(before);
    await drawArrow(guest, [.5, .3], [.6, .45]);
    await expect(drawn(guest)).toHaveCount(before + 1);
    await expect(drawn(owner)).toHaveCount(before + 1);
    await expect(bubble(owner, "Practice Assistant")).toHaveAccessibleName("Take control: Practice Assistant, Round 2");
    const rounds = await openRounds(owner);
    await expect(rounds.locator(".review-round").filter({ has: owner.locator(".live-round-people") })).toHaveText(/2/);
    await shot("2-list-of-rounds");
    await owner.keyboard.press("Escape");

    // Take control: the owner goes where the guest is and sees their drawing; both can draw.
    await bubble(owner, "Practice Assistant").click();
    await expectRound(owner, 2);
    await expect(drawn(owner)).toHaveCount(before + 1);
    await expect(owner.locator(".live-frame")).toBeVisible();
    await pickRound(guest, 1);
    await expectRound(owner, 1);
    await shot("3-take-control");
    await pickRound(guest, 2);
    await expectRound(owner, 2);
    await drawArrow(owner, [.35, .6], [.45, .7]);
    await expect(drawn(guest)).toHaveCount(before + 2);
    // Pointing at the same bubble shows the X, and a click ends it.
    await bubble(owner, "Practice Assistant").hover();
    await expect(bubble(owner, "Practice Assistant")).toHaveAccessibleName("Stop taking control of Practice Assistant");
    await bubble(owner, "Practice Assistant").click();
    await expect(owner.locator(".live-frame")).toHaveCount(0);

    // One evaluation for both. While the owner follows, it opens, fills the page and closes as the guest's does.
    await bubble(owner, "Practice Assistant").click();
    const theirs = await openEvaluation(guest);
    await expect(evaluationPanel(owner)).toHaveAttribute("data-place", "open");
    await theirs.getByRole("button", { name: "Text", exact: true }).click();
    await guest.keyboard.type("They smoke mid first");
    await expect(notes(owner)).toHaveValue("They smoke mid first");
    await expect(evaluationPage(owner).getByRole("button", { name: /Practice Assistant/ })).toBeVisible();
    await evaluationPage(owner).getByRole("button", { name: "Text", exact: true }).click();
    await owner.keyboard.type("Hold the push until the smoke fades");
    await expect(notes(guest)).toHaveCount(2);
    await expect(notes(guest).nth(1)).toHaveValue("Hold the push until the smoke fades");
    await expect(owner.locator(".live-frame")).toBeVisible();
    await shot("4-evaluation");
    await theirs.getByRole("button", { name: "Full page" }).click();
    await expect(evaluationPanel(owner)).toHaveAttribute("data-place", "full");
    await shot("5-full-page");
    await theirs.getByRole("button", { name: "Full page" }).click();
    await expect(evaluationPanel(owner)).toHaveAttribute("data-place", "open");
    await guest.getByRole("tab", { name: "Replay" }).click();
    await expect(evaluationPanel(owner)).toHaveCount(0);
    // A note written while watching reaches the other's evaluation too.
    await (await turnOnNoteBar(guest)).fill("Their lurk goes mid");
    await guest.keyboard.press("Enter");
    await openEvaluation(owner);
    await expect(notes(owner)).toHaveCount(3);
    await expect(notes(owner).nth(2)).toHaveValue("Their lurk goes mid");
    await expect(owner.locator(".live-frame")).toBeVisible();
    await bubble(owner, "Practice Assistant").click();
    await expect(owner.locator(".live-frame")).toHaveCount(0);

    // Can view takes the guest's tools away at once. The drawings stay.
    await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
    await expect(pop.getByRole("listitem")).toContainText("Practice Assistant");
    await expect(pop.getByRole("listitem")).not.toContainText("Invited");
    await pop.getByRole("combobox", { name: "Access for Practice Assistant" }).selectOption("view");
    await expect(drawingTools(guest)).toHaveCount(0);
    await expect(guest.getByRole("textbox", { name: /^Note at Round/ })).toHaveCount(0);
    await expect(drawn(guest)).toHaveCount(before + 2);
    await shot("6-can-view");

    // A reload brings the guest back into the same game, with its drawings.
    await guest.reload();
    await roundLoaded(guest);
    await expect(bubble(owner, "Practice Assistant")).toBeVisible();
    await pickRound(guest, 2);
    await expect(drawn(guest)).toHaveCount(before + 2);

    // Taken out, they are in their Library with a short line, and their bubble goes.
    await pop.getByRole("button", { name: "Remove Practice Assistant" }).click();
    await expect(guest.getByText("That game is no longer shared with you.")).toBeVisible();
    await expect(bubble(owner, "Practice Assistant")).toHaveCount(0);
    expect(faults).toEqual([]);
  });
}
