import { expect, test } from "@playwright/test";
import { signIn } from "./support/session";
import { pickRound, roundLoaded } from "./support/roundPlayer";

test("a failed round is shown in red and a retry brings back its recorded players", async ({ page }) => {
  await signIn(page);
  const game = "/library/games/practice.1.ascent";
  const round = "**/api/games/practice.1.ascent/rounds/2";
  await page.goto(game);
  await roundLoaded(page);
  await page.route(round, route => route.fulfill({ status: 503 }));
  await pickRound(page, 2);

  const roster = page.getByRole("complementary", { name: "Round details" });
  const error = roster.getByRole("alert");
  await expect(error).toContainText("Round 2 didn't load");
  await expect(error).toHaveClass("form-error");
  await expect(error).toHaveCSS("color", "rgb(255, 107, 107)");
  await expect(page.locator(".review-map-notices .form-error")).toContainText("Round 2 didn't load");
  await expect(roster.getByText("Players not recorded")).toBeHidden();
  await expect(page.getByText("Kills and spike missing")).toBeHidden();

  await page.unroute(round);
  await roster.getByRole("button", { name: "Try again" }).click();
  await roundLoaded(page);
  await expect(error).toBeHidden();
  await expect(page.locator(".map-player")).toHaveCount(2);
  await expect(roster.getByText("Players not recorded")).toBeHidden();
});
