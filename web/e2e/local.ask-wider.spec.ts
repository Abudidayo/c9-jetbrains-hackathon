import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./support/session";
import { sweep } from "./support/sweep";

/**
 * Questions that look beyond the open game, on the invented games of `service/tests/invented_library.py`: example 2 in
 * docs/research/assistant-harness.md. The model is a stand-in; the games, counts and checks are the service's own.
 */
const game = "ex2-open.1.ascent";
const question = "What does Sentinels usually do during eco rounds?";

// The service answers one question at a time, so these don't run beside each other.
// Each answer reads several games, which takes a busy computer a while.
test.describe.configure({ mode: "serial", timeout: 180_000 });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.request.delete(`/api/work/games/${game}`);
  await page.goto(`/library/games/${game}`);
  await expect(page.getByRole("list", { name: "Events in this round" })).toBeVisible();
  await page.getByRole("button", { name: "Ask little homie" }).click();
});

const panel = (page: Page) => page.getByRole("complementary", { name: "Ask little homie" });
const games = (page: Page) => panel(page).getByRole("list", { name: "Looked at", exact: true }).getByRole("listitem");

const round = (page: Page, number: number | string) =>
  page.getByRole("region", { name: "Round selection" }).getByRole("radio", { name: new RegExp(`^Round ${number}, `) });

async function ask(page: Page, text = question) {
  await panel(page).getByRole("textbox", { name: "Ask a question" }).fill(text);
  await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
  await expect(games(page)).not.toHaveCount(0, { timeout: 60_000 });
}

/** Keeps a picture of the screen for the person checking it, when ASK_SCREENSHOTS names a folder. */
async function picture(page: Page, name: string) {
  const folder = process.env.ASK_SCREENSHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, animations: "disabled" });
}

test("names each game it read, keeps them apart, and counts again without one", async ({ page }) => {
  await ask(page);
  const answer = panel(page);
  await expect(games(page)).toHaveCount(5);
  await expect(games(page).first()).toHaveText(/^This game, 14 Nov\d+ rounds$/);
  await expect(answer.getByText("Not looked at: Sentinels on other maps")).toBeVisible({ timeout: 20_000 });
  await expect(answer.locator(".ask-fact").filter({ hasText: "in this game" })).toHaveCount(1);
  await expect(answer.locator(".ask-fact").filter({ hasText: "against Paper Rex" })).toHaveCount(1);
  // The place is marked once, not once for each opponent.
  await expect(page.locator(".homie-layer [data-homie-marks]").getByText("B Site", { exact: true })).toHaveCount(1);
  await answer.getByText("Not looked at: Sentinels on other maps").scrollIntoViewIfNeeded();
  await picture(page, "21-looked-at-end");
  await games(page).first().scrollIntoViewIfNeeded();
  await picture(page, "20-looked-at");

  await answer.getByRole("button", { name: "Leave out vs Paper Rex, 30 Oct" }).click();
  await expect(games(page)).toHaveCount(4, { timeout: 60_000 });
  await expect(answer.getByText("Not looked at: Games you removed")).toBeVisible({ timeout: 20_000 });
  await expect(answer.getByRole("link", { name: /vs Paper Rex, 30 Oct/ })).toHaveCount(0);

  await answer.getByRole("button", { name: "This game only" }).click();
  await expect(answer.getByRole("button", { name: "Include", exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(games(page)).toHaveCount(0);
  await expect(answer.getByText("This is one game only, so it can't say what a team usually does.")).toBeVisible();
  await picture(page, "22-this-game-only");
  await answer.getByRole("button", { name: "Include", exact: true }).click();
  await expect(games(page)).toHaveCount(4, { timeout: 60_000 });
});

test("opens a named game at the named round, and keeps this one where it was", async ({ page }) => {
  await round(page, 3).check();
  await ask(page);
  const named = panel(page).getByRole("list", { name: "Rounds counted, vs Paper Rex, 30 Oct" }).getByRole("link").first();
  await expect(named).toBeVisible({ timeout: 20_000 });
  const number = (await named.textContent())!.trim();
  await named.click();
  await expect(page).toHaveURL(new RegExp(`/library/games/ex2-paper-1\\.1\\.ascent\\?round=${number}\\b`));
  await expect(round(page, number)).toBeChecked();
  await picture(page, "23-other-game");
  await page.getByRole("link", { name: /^Back to / }).click();
  await expect(round(page, 3)).toBeChecked();
  await expect(games(page)).toHaveCount(5);
});

test("keeps each team apart when it answers how teams play against a setup", async ({ page }) => {
  await round(page, 5).check();
  await ask(page, "How do teams get onto B against this?");
  const facts = panel(page).locator(".ask-fact-text");
  await expect(panel(page).getByText(/^A round counts as like round 5 when its defense used /)).toBeVisible({ timeout: 60_000 });
  const texts = await facts.allTextContents();
  expect(texts.length).toBeGreaterThan(1);
  for (const text of texts) expect(text).toMatch(/^(100 Thieves|Paper Rex|Cloud9) used .+ in \d+ of \d+ attack rounds/);
  await games(page).first().scrollIntoViewIfNeeded();
  await picture(page, "24-against-a-setup");
});

test("keeps the games in their place at every width", async ({ page }) => {
  await ask(page);
  await sweep(page, "Ask, looked at other games", async () => {});
});
