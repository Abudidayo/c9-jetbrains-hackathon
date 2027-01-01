import { expect, test } from "@playwright/test";

// A box that is still hidden can't take the focus, which only a real browser shows.
const game = "/library/games/showmatch.1.ascent?round=7&seconds=47";

test("About takes the keyboard's focus when it opens, and gives it back on Esc", async ({ page }) => {
  await page.goto("/library");
  const about = page.getByRole("button", { name: "About" });
  await about.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "About Team Scouter" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(about).toBeFocused();
});

test("the rounds pop-up takes the focus, and Tab goes into it", async ({ page }) => {
  await page.goto(game);
  const opener = page.getByRole("button", { name: /pick a round/ });
  await opener.focus();
  await page.keyboard.press("Enter");
  const rounds = page.getByRole("dialog", { name: "Rounds" });
  await expect(rounds).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(rounds.getByRole("radio", { checked: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
});

test("Pick rounds takes the focus to its pop-up, and Esc brings it back to Pick rounds", async ({ page }) => {
  await page.goto(game);
  await page.getByRole("tab", { name: "Heatmap" }).click();
  const pick = page.getByRole("button", { name: "Pick rounds" });
  await pick.focus();
  await page.keyboard.press("Enter");
  const rounds = page.getByRole("dialog", { name: "Pick rounds" });
  await expect(rounds).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rounds).toBeHidden();
  await expect(pick).toBeFocused();
});
