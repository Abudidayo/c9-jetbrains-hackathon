import { expect, test, type Page } from "@playwright/test";

// Let pending sample responses finish before Playwright closes their page.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "wait" });
});

async function openEconomy(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto("/library/games/showmatch.1.ascent?round=7");
  await page.getByRole("tab", { name: "Stats" }).click();
  await page.getByRole("tab", { name: "Economy" }).click();
  await expect(page.getByRole("region", { name: /^Sentinels bought, round 7$/ })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

const panel = (page: Page) => page.locator(".stats-panel");

for (const [width, height] of [[1280, 720], [1440, 900], [390, 800]] as const) {
  test(`every round fits the chart's width with no sideways scroll at ${width}x${height}`, async ({ page }) => {
    await openEconomy(page, width, height);
    const chart = page.getByRole("group", { name: "Choose a round on the chart" });
    const rounds = chart.locator(".economy-round");
    await expect(rounds).toHaveCount(22);
    const box = (await panel(page).boundingBox())!;
    const last = (await rounds.last().boundingBox())!;
    expect(last.x + last.width).toBeLessThanOrEqual(box.x + box.width);
    expect(await panel(page).evaluate((node) => [node, ...node.querySelectorAll("*")]
      .filter((el) => !el.closest(".sr-only") && el.scrollWidth > el.clientWidth + 1
        && ["auto", "scroll"].includes(getComputedStyle(el).overflowX)).length)).toBe(0);
  });
}

test("the chart and both teams' buys are in view without scrolling on a 1440x900 laptop", async ({ page }) => {
  await openEconomy(page, 1440, 900);
  expect(await panel(page).evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true);
  for (const name of ["Cloud9", "Sentinels"]) {
    await expect(page.getByRole("table", { name: `${name} bought at barrier drop, round 7` }).getByRole("row")).toHaveCount(6);
  }
});

test("only the panel scrolls, up and down, on a 1280x720 laptop", async ({ page }) => {
  await openEconomy(page, 1280, 720);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true);
});

test("pointing at a round opens its card, and a click chooses it", async ({ page }) => {
  await openEconomy(page, 1440, 900);
  const round = page.getByRole("button", { name: /^Round 15\./ });
  await round.hover();
  await expect(page.locator(".economy-tip")).toContainText("Round 15");
  await round.click();
  await expect(page.getByRole("region", { name: "Cloud9 bought, round 15" })).toBeVisible();
});

test("a buy level's name opens the Buy levels card", async ({ page }) => {
  await openEconomy(page, 1440, 900);
  await page.getByRole("button", { name: "Full buy: what it means" }).click();
  await expect(page.getByRole("region", { name: "Buy levels" })).toBeVisible();
});
