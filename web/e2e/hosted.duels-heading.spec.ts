import { expect, test } from "@playwright/test";
import { useLongNames } from "./support/longNames";

test("both team names stay readable when the narrow Duels grid scrolls", async ({ page }) => {
  await useLongNames(page);
  await page.goto("/library/games/showmatch.1.ascent");
  await page.getByRole("tab", { name: "Stats" }).click();
  const scroll = page.locator(".duels-scroll");
  await expect(scroll).toBeVisible();
  await scroll.evaluate(node => { node.style.width = "260px"; });
  await page.evaluate(() => document.fonts.ready);
  const teams = scroll.locator(".duels-team-head .review-team");
  await expect(teams).toHaveCount(2);
  await expect(teams.first()).toContainText("Cloud9 Blue Academy Development Squad");
  const left = (await teams.last().boundingBox())!.x;
  expect(await scroll.evaluate(node => {
    node.scrollLeft = node.scrollWidth;
    return node.scrollLeft;
  })).toBeGreaterThan(0);
  const coach = (await teams.first().boundingBox())!;
  const opponent = (await teams.last().boundingBox())!;
  expect(opponent.x).toBeGreaterThanOrEqual(coach.x + coach.width);
  expect(Math.abs(opponent.x - left)).toBeLessThan(2);
  for (const team of await teams.all()) {
    expect(await team.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  }
});
