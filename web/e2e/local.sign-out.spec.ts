import { expect, test, type Page } from "@playwright/test";
import { openEvaluation, turnOnNoteBar } from "./support/evaluation";
import { roundLoaded } from "./support/roundPlayer";
import { coach, signIn } from "./support/session";
import { drawArrow, drawn, newPerson, sharer, signInWith } from "./support/together";

// Signing out on the coach's own computer, where several people can use one browser. Each check has an invented game no
// other local check opens: they share one service.

async function open(page: Page, game: string) {
  await page.goto(`/library/games/${game}`);
  await roundLoaded(page);
}

const signOut = async (page: Page) => {
  await page.getByRole("banner").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/sign-in/);
};

/** To a game without a reload, as the page keeps its memory. */
async function goTo(page: Page, game: string) {
  await page.evaluate((path) => {
    window.history.pushState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, `/library/games/${game}`);
  await roundLoaded(page);
}

test("an unfinished note waits for the person who wrote it, and nobody else sees it", async ({ page }) => {
  await signIn(page);
  await open(page, "ex2-haven.1.haven");
  await (await turnOnNoteBar(page)).fill("Their lurk is late");
  await signOut(page);
  await signInWith(coach, page);
  await expect(page).not.toHaveURL(/sign-in/);
  await goTo(page, "ex2-haven.1.haven");
  await expect(await turnOnNoteBar(page)).toHaveValue("Their lurk is late");
  await signOut(page);

  await signInWith(await newPerson(page, "Practice Newcomer"), page);
  await expect(page).not.toHaveURL(/sign-in/);
  await goTo(page, "ex2-haven.1.haven");
  await expect(await turnOnNoteBar(page)).toHaveValue("");
});

test("a tab shows who signed in last in another one, also once it is signed out", async ({ context, page }) => {
  const first = await newPerson(page, "Practice Newcomer");
  await page.goto("/sign-in");
  const other = await context.newPage();
  await other.goto("/sign-in");
  await signInWith(first, page);
  await expect(page.getByRole("banner")).toContainText("Practice Newcomer");
  // A signed-out tab is signed in along with it.
  await expect(other.getByRole("banner")).toContainText("Practice Newcomer");
  await goTo(page, "ex2-haven.1.haven");

  await signOut(other);
  await expect(page).toHaveURL(/sign-in/);
  await signInWith(sharer, other);
  await expect(other.getByRole("banner")).toContainText("Practice Owner");
  await expect(page.getByRole("banner")).toContainText("Practice Owner");
  await expect(page.getByRole("banner")).not.toContainText("Practice Newcomer");
  await expect(page).toHaveURL(/ex2-haven\.1\.haven/);

  await signOut(page);
  await expect(other).toHaveURL(/sign-in/);
  await signInWith(first, other);
  await expect(page.getByRole("banner")).toContainText("Practice Newcomer");
  await goTo(page, "ex2-haven.1.haven");

  // The same person signing in again takes the other tab along too, back to where it was.
  await signOut(other);
  await expect(page).toHaveURL(/sign-in/);
  await signInWith(first, other);
  await expect(page.getByRole("banner")).toContainText("Practice Newcomer");
  await expect(page).toHaveURL(/ex2-haven\.1\.haven/);
});

test("what was typed and drawn right before signing out is saved", async ({ page }) => {
  await signIn(page);
  await open(page, "ex2-paper-2.1.ascent");
  const before = await drawn(page).count();
  const title = (await openEvaluation(page)).getByRole("textbox", { name: "Title", exact: true });
  const plan = `Plan ${Date.now()}`;
  await drawArrow(page, [.3, .6], [.45, .7]);
  await title.fill(plan);
  await signOut(page);

  await signIn(page);
  await open(page, "ex2-paper-2.1.ascent");
  await expect((await openEvaluation(page)).getByRole("textbox", { name: "Title", exact: true })).toHaveValue(plan);
  await expect(drawn(page)).toHaveCount(before + 1);
});
