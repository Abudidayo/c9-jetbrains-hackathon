import { expect, test, type Page } from "@playwright/test";
import { longNames, useLongNames } from "./support/longNames";

/** Takes a part of the Stats tab whole with the camera, and saves it. */
async function take(page: Page, part: ReturnType<Page["locator"]>) {
  await page.getByRole("button", { name: "Take a snapshot" }).click();
  await part.click();
  await page.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

for (const [width, height] of [[1024, 850], [768, 850]]) {
  test(`a saved Duels table and buy keep their players' names beside the map at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/library/games/showmatch.1.ascent?round=7");
    await page.getByRole("tab", { name: "Stats" }).click();
    await take(page, page.locator(".duels-sub").first());
    await page.getByRole("tab", { name: "Economy" }).click();
    await take(page, page.getByRole("region", { name: "Cloud9 bought, round 7" }).locator(".economy-team-head"));
    await page.getByRole("tab", { name: "Evaluation" }).click();
    await page.evaluate(() => document.fonts.ready);

    const pictures = page.locator(".evaluation-snapshot-picture");
    const rows = pictures.locator("[data-kind=duels_table] tbody .duels-player b");
    await expect(rows).toHaveCount(5);
    const buys = pictures.locator("[data-kind=economy_team] .economy-player > span");
    await expect(buys).toHaveCount(5);
    // Every name has room to read, not cut to a letter or to nothing.
    for (const names of [rows, buys]) {
      const widths = await names.evaluateAll((all) => all.map((name) => Math.min(name.clientWidth, name.scrollWidth)));
      expect(Math.min(...widths)).toBeGreaterThanOrEqual(20);
    }
    // The coach's team's name over the rows sits on one line.
    const team = pictures.locator("[data-kind=duels_table] .duels-team-head[data-team=coach] .review-team");
    expect(await team.evaluate((name) => name.getBoundingClientRect().height)).toBeLessThan(24);
    // The saved buy keeps its team's colour, as the live block does (D-027).
    const colour = await pictures.locator("[data-kind=economy_team] .review-team").first()
      .evaluate((name) => getComputedStyle(name).color);
    expect(colour).toBe("rgb(19, 235, 201)");
  });
}

for (const [width, height] of [[1440, 900], [1024, 768]]) {
  test(`a saved duel cuts a long name short before the score at ${width}x${height}`, async ({ page }) => {
    await useLongNames(page);
    await page.setViewportSize({ width, height });
    await page.goto("/library/games/showmatch.1.ascent");
    await page.getByRole("tab", { name: "Stats" }).click();
    const long = longNames.Kite;
    await page.locator(`.duels-grid tbody th[title^="${long}"]`).locator("xpath=..").locator(".duels-cell").first().click();
    await take(page, page.locator(".duels-fights").first());
    await page.getByRole("tab", { name: "Evaluation" }).click();
    await page.evaluate(() => document.fonts.ready);

    const head = page.locator(".evaluation-snapshot-picture .duel-card-head").first();
    await expect(head).toBeVisible();
    const [coach, score, opponent] = await head.evaluate((row) =>
      [row.children[0].querySelector("b")!, row.children[1], row.children[2].querySelector("b")!].map((part) => {
        // Where the letters are drawn: past the box of a name too long for it, unless the box cuts it.
        const range = document.createRange();
        range.selectNodeContents(part);
        const letters = range.getBoundingClientRect();
        const box = part.getBoundingClientRect();
        const clips = getComputedStyle(part).overflowX !== "visible";
        return {
          left: clips ? Math.max(letters.left, box.left) : letters.left,
          right: clips ? Math.min(letters.right, box.right) : letters.right,
          cut: part.scrollWidth > part.clientWidth,
        };
      }));
    expect(coach.right).toBeLessThanOrEqual(score.left);
    expect(score.right).toBeLessThanOrEqual(opponent.left);
    // A name cut short ends with dots, and says itself in full on hover.
    const name = head.locator(".duels-player").first();
    await expect(name).toHaveAttribute("title", new RegExp(`^${long}, `));
    // An ordinary name is whole.
    expect(opponent.cut).toBe(false);
    if (coach.cut) expect(await name.locator("b").evaluate((b) => getComputedStyle(b).textOverflow)).toBe("ellipsis");
  });
}
