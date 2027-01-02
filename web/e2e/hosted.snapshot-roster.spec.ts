import { expect, test } from "@playwright/test";
import { pickRound } from "./support/roundPlayer";

test("a roster snapshot keeps the Replay's ability states and gives the picture room at both edges", async ({ page }) => {
  await page.setViewportSize({ width: 1640, height: 1000 });
  await page.goto("/library/games/showmatch.1.ascent");
  await pickRound(page, 13);
  const slider = page.getByRole("slider", { name: "Time in round" });
  await expect(slider).toBeEnabled();
  await slider.fill("49");

  const ultimate = page.getByRole("list", { name: "Abilities of Marlo" })
    .getByRole("listitem", { name: /^Viper's Pit,/ }).locator(".review-ability-icon + b");
  await expect(ultimate).toHaveText(/^\d+\/9$/);
  const points = await ultimate.textContent();
  await page.getByRole("button", { name: "Snapshot: Cloud9 players", exact: true }).click();
  await page.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("tab", { name: "Evaluation" }).click();

  const picture = page.locator(".evaluation-snapshot-picture");
  const roster = picture.locator(".review-roster-team");
  await expect(roster).toBeVisible();
  const outer = (await picture.boundingBox())!;
  const inner = (await roster.boundingBox())!;
  expect.soft(inner.x - outer.x).toBeGreaterThanOrEqual(12);
  expect.soft(outer.x + outer.width - inner.x - inner.width).toBeGreaterThanOrEqual(12);
  const savedUltimate = roster.locator('[aria-label="Abilities of Marlo"] [data-ultimate] .review-ability-icon + b');
  await expect(savedUltimate).toHaveText(points!);
});
