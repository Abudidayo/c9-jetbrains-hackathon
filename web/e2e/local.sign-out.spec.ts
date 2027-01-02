import { expect, test, type Page } from "@playwright/test";
import { openEvaluation, turnOnNoteBar } from "./support/evaluation";
import { useInvented } from "./support/invented";
import { roundLoaded } from "./support/roundPlayer";
import { signIn } from "./support/session";
import { assistant, drawArrow, drawn, signInWith } from "./support/together";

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

test("the next person doesn't see a note the last one was still writing", async ({ page }) => {
  await useInvented(page);
  await signIn(page);
  await open(page, "ex2-haven.1.haven");
  await (await turnOnNoteBar(page)).fill("Their lurk is late");
  await signOut(page);

  // Without a reload, as the page keeps its memory.
  await signInWith(assistant, page);
  await expect(page).not.toHaveURL(/sign-in/);
  await page.getByRole("link", { name: "Library" }).click();
  await page.locator('a[href="/library/games/ex2-haven.1.haven"]').first().click();
  await roundLoaded(page);
  await expect(await turnOnNoteBar(page)).toHaveValue("");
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
