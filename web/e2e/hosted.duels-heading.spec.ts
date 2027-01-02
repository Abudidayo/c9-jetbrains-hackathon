import { expect, test, type Page } from "@playwright/test";
import { longNames, useLongNames } from "./support/longNames";

/** The windows the owner checks the Stats panel at: two laptops and two phones. */
const windows = [[1280, 720], [1440, 900], [390, 800], [360, 740]] as const;

const original = longNames.Cloud9;
test.afterEach(async ({ page }) => {
  // A background request can still be using the team's name when the last layout check finishes.
  try {
    await page.unrouteAll({ behavior: "wait" });
  } finally {
    longNames.Cloud9 = original;
  }
});

async function openDuels(page: Page) {
  await page.goto("/library/games/showmatch.1.ascent");
  await page.getByRole("tab", { name: "Stats" }).click();
  await expect(page.locator(".duels-grid")).toBeVisible();
  await fontsLoaded(page);
}

/** Narrow cells use a narrower font, which loads once a cell needs it. Until then the words are in a wider one. */
const fontsLoaded = (page: Page) => page.evaluate(async () => {
  document.body.getBoundingClientRect();
  await document.fonts.ready;
});

/** Every box inside the grid that scrolls or cuts its content sideways, with how far. */
const sidewaysOverflow = (page: Page) => page.locator(".stats-panel").evaluate((panel) =>
  [panel, ...panel.querySelectorAll("*")]
    .filter((node) => !node.closest(".sr-only") && node.scrollWidth > node.clientWidth + 1
      && ["auto", "scroll", "hidden"].includes(getComputedStyle(node).overflowX)
      && getComputedStyle(node).textOverflow !== "ellipsis")
    .map((node) => `${node.className}: ${node.scrollWidth} > ${node.clientWidth}`));

for (const [width, height] of windows) {
  test(`all five players a side fit the panel without scrolling at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openDuels(page);
    const panel = (await page.locator(".stats-panel").boundingBox())!;
    const grid = page.locator(".duels-grid");
    const cells = grid.locator(".duels-cell");
    await expect(cells).toHaveCount(25);
    expect(await sidewaysOverflow(page)).toEqual([]);
    for (const cell of await cells.all()) {
      const box = (await cell.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(panel.x);
      expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width);
    }
    // No dark blocks behind the names: the row names and the corner sit on the panel itself.
    for (const name of await grid.locator("tbody th, thead td").all()) {
      expect(await name.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
    }
    // A player's name is whole, or ends in an ellipsis with the full name and agent on hover.
    for (const name of await grid.locator("th[title] b").all()) {
      const cut = await name.evaluate((node) => node.scrollWidth > node.clientWidth);
      if (cut) expect(await name.evaluate((node) => getComputedStyle(node).textOverflow)).toBe("ellipsis");
      expect(await name.evaluate((node) => node.closest("th")!.title)).toContain(await name.textContent());
    }
  });
}

for (const name of [original, "NorthbridgeEsportsAcademy"]) {
  test(`both team names stay readable and level over the grid - ${name}`, async ({ page }) => {
    longNames.Cloud9 = name;
    await useLongNames(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await openDuels(page);
    const teams = page.locator(".duels-team-head .review-team");
    await expect(teams).toHaveCount(2);
    await expect(teams.first()).toContainText(name);
    const coach = (await teams.first().boundingBox())!;
    const opponent = (await teams.last().boundingBox())!;
    expect(opponent.x).toBeGreaterThanOrEqual(coach.x + coach.width);
    for (const team of await teams.all()) {
      expect(await team.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    }
    // The lines in each team's colour under the two names are level.
    const heads = page.locator(".duels-team-head");
    const bottoms = await heads.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().bottom)));
    expect(bottoms[0]).toBe(bottoms[1]);
    expect(await sidewaysOverflow(page)).toEqual([]);
  });
}

for (const opponents of [6, 7]) {
  test(`row names stay readable with ${opponents} opponents`, async ({ page }) => {
    await page.route("**/games/*/stats/duels", async route => {
      const response = await route.fetch();
      const json = await response.json();
      const players = json.rosters[1].players;
      while (players.length < opponents) {
        players.push({ ...players[0], player_id: `sub-${players.length}`, name: "Reserve" });
      }
      await route.fulfill({ response, json });
    });
    await openDuels(page);
    await expect(page.locator(".duels-cell")).toHaveCount(opponents * 5);
    for (const width of [1440, 1280, 1024, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await fontsLoaded(page);
      const grid = page.locator(".duels-grid");
      const names = grid.locator("tbody th b");
      expect(await names.evaluateAll(nodes => nodes.every(node => node.clientWidth >= Math.min(34, node.scrollWidth)))).toBe(true);
      expect((await grid.locator(".duels-corner .review-team").boundingBox())!.height).toBeLessThan(25);
      expect(await sidewaysOverflow(page)).toEqual([]);
      const cells = grid.locator(".duels-cell");
      expect(await cells.evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1))).toBe(true);
      expect(await grid.evaluate(node => node.scrollWidth <= node.parentElement!.clientWidth + 6)).toBe(true);
    }
  });
}
