import { expect, test, type Page } from "@playwright/test";
import { openEvaluation } from "./support/evaluation";
import { roundLoaded } from "./support/roundPlayer";
import { coach } from "./support/session";
import { assistant, drawArrow, drawn, newPerson, notes, signInWith, signOutHere } from "./support/together";

// Someone else signs in on a page that stays open. They start with nothing of the person before them, and that person
// finds their own work again. Each check shares as an owner of its own.
const game = "showmatch.1.ascent";
/** Someone who may ask little homie. Only this check asks as them: each person gets one answer at a time. */
const scout = { email: "scout@example.test", password: coach.password };

const question = "Who won more fights between Kite and Juno in this game?";

const share = (page: Page) => page.getByRole("banner").getByRole("button", { name: "Share" });
const pop = (page: Page) => page.getByRole("dialog", { name: "Share" });
const title = async (page: Page) => (await openEvaluation(page)).getByRole("textbox", { name: "Title", exact: true });

/** A new owner shares the game with the assistant, with a title and an arrow in it. */
async function sharedGame(page: Page) {
  const owner = await newPerson(page, "Practice Owner");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/library/games/${game}`);
  await roundLoaded(page);
  const before = await drawn(page).count();
  await share(page).click();
  await signInWith(owner, page);
  await pop(page).getByRole("textbox", { name: "Invite by email" }).fill(assistant.email);
  await page.keyboard.press("Enter");
  await expect(pop(page).getByRole("listitem")).toContainText(assistant.email);
  await page.keyboard.press("Escape");
  await (await title(page)).fill("For the owner only");
  await drawArrow(page, [.4, .4], [.55, .55]);
  await expect(drawn(page)).toHaveCount(before + 1);
  return { owner, before };
}

test("someone else who signs in through Share shares nothing of the owner before them", async ({ page }) => {
  const next = await newPerson(page, "Practice Newcomer");
  const { owner, before } = await sharedGame(page);
  await signOutHere(page);

  const started = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/rooms"));
  await share(page).click();
  await signInWith(next, page);
  await expect(pop(page)).toBeVisible();
  await pop(page).getByRole("textbox", { name: "Invite by email" }).fill("someone@example.test");
  await page.keyboard.press("Enter");
  expect((await started).postDataJSON()).toEqual({ game_id: game, evaluation: null, drawings: null });
  await expect(pop(page).getByRole("listitem")).toContainText("someone@example.test");
  await page.keyboard.press("Escape");
  await expect(await title(page)).toHaveValue("");
  await expect(drawn(page)).toHaveCount(before);

  // The owner comes back to what they left.
  await signOutHere(page);
  await share(page).click();
  await signInWith(owner, page);
  await expect(pop(page).getByRole("listitem")).toContainText(assistant.email);
  await page.keyboard.press("Escape");
  await expect(await title(page)).toHaveValue("For the owner only");
  await expect(drawn(page)).toHaveCount(before + 1);

  // What they write and draw signed out goes into their shared game as they sign in again, nothing in it twice.
  await signOutHere(page);
  await (await title(page)).fill("Written while signed out");
  await page.getByRole("group", { name: "Add to the evaluation" }).getByRole("button", { name: "Text", exact: true }).click();
  await page.keyboard.insertText("Hold mid after the plant");
  await drawArrow(page, [.3, .6], [.45, .7]);
  await expect(drawn(page)).toHaveCount(before + 2);
  await share(page).click();
  await signInWith(owner, page);
  await expect(pop(page).getByRole("listitem")).toContainText(assistant.email);
  await page.keyboard.press("Escape");
  await page.reload();
  await roundLoaded(page);
  await expect(await title(page)).toHaveValue("Written while signed out");
  await expect(notes(page)).toHaveCount(1);
  await expect(notes(page)).toHaveValue("Hold mid after the plant");
  await expect(drawn(page)).toHaveCount(before + 2);
});

test("someone else who signs in at a question gets their answer, and nothing of the owner before them", async ({ page }) => {
  const { owner, before } = await sharedGame(page);
  const room = ((await (await page.request.get("/api/rooms")).json()) as { id: string }[])[0].id;
  const panel = page.getByRole("complementary", { name: "Ask little homie" });
  const field = panel.getByRole("textbox", { name: "Ask a question" });

  /** The scout signs in at the question, and sees their answer with a game of their own around it. */
  async function scoutSignsIn() {
    await signInWith(scout, page);
    await expect(panel.getByText("Juno won 5 of 6 fights against Kite over 22 rounds.")).toBeVisible();
    await expect(field).toHaveValue("");
    await expect(page.getByRole("banner")).toContainText("Practice Scout");
    await expect(drawn(page)).toHaveCount(before);
    await expect(await title(page)).toHaveValue("");
    await share(page).click();
    await expect(pop(page)).toBeVisible();
    await expect(pop(page)).not.toContainText(assistant.email);
    await page.keyboard.press("Escape");
  }

  // The owner signed out, and the question was asked after that.
  await signOutHere(page);
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await field.fill(question);
  await page.keyboard.press("Enter");
  await expect(panel.getByLabel("Email")).toBeFocused();
  await scoutSignsIn();
  await signOutHere(page);

  // The owner's sign-in runs out while they type another question.
  await share(page).click();
  await signInWith(owner, page);
  await expect(pop(page).getByRole("listitem")).toContainText(assistant.email);
  await page.keyboard.press("Escape");
  await expect(await title(page)).toHaveValue("For the owner only");
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await field.fill(question);
  await page.context().clearCookies();
  await page.keyboard.press("Enter");
  await expect(panel.getByLabel("Email")).toBeFocused();
  await field.fill("Still being typed");
  await scoutSignsIn();

  // The scout's Library has no card of the owner's shared game.
  await page.getByRole("link", { name: "Library" }).first().click();
  await expect(page.locator(`a[href="/library/games/${game}"]`).first()).toBeVisible();
  await expect(page.locator(`a[href*="room=${room}"]`)).toHaveCount(0);
  await signOutHere(page);
});
