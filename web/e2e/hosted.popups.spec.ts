import { expect, test } from "@playwright/test";
import { openSettings } from "./support/roundPlayer";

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

test("the review and game lists use one surface for pop-ups and tips", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const tab = (name: string) => page.getByRole("tab", { name, exact: true }).click();
  async function surface(selector: string) {
    const popup = page.locator(selector).first();
    await expect(popup).toBeVisible();
    return popup.evaluate(element => {
      const style = getComputedStyle(element);
      return { fill: style.backgroundColor, shadow: style.boxShadow, corner: style.borderRadius };
    });
  }

  await page.goto("/library");
  await button("Sort and filter").click();
  const reference = await surface(".my-team-panel");
  expect(reference.shadow).not.toBe("none");
  async function matches(selector: string) {
    expect.soft(await surface(selector), selector).toEqual(reference);
  }

  await page.keyboard.press("Escape");
  await button("About").click();
  await matches(".app-about");
  await page.goto("/my-team");
  await page.getByRole("list", { name: "Recent results" }).getByRole("link").first().hover();
  await matches(".my-team-result-tip");
  await button("Other teams").click();
  await matches(".my-team-other .my-team-panel");

  await page.goto(game);
  await button("Settings").hover();
  await matches(".round-player-tip");
  await button("Settings").click();
  await matches('.review-pop[aria-label="Settings"]');
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /pick a round/ }).click();
  await matches('.review-pop[aria-label="Rounds"]');
  await page.locator(".review-round").nth(4).hover();
  await matches(".round-buy-card");
  await page.locator(".round-buy-ult").first().hover();
  await matches(".round-buy-tip");

  await page.goto(game);
  await tab("Utility");
  const stack = page.locator(".utility-mark[aria-expanded]").first();
  await expect(stack).toBeVisible();
  const { x, y, width, height } = (await stack.boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await matches(".utility-uses");

  await tab("Heatmap");
  await button("Pick rounds").click();
  await matches('.review-pop[aria-label="Pick rounds"]');
  await page.keyboard.press("Escape");
  await button("Select games").click();
  await matches(".heat-games");
  await page.goto(game);
  await tab("Heatmap");
  await button("Deaths").click();
  const square = page.locator(".heat-target").first();
  // The heat is drawn over the map's picture, which GitHub doesn't have.
  await expect(square.or(page.getByText("Heat needs the map picture"))).toBeVisible();
  if (await square.count()) {
    await square.focus();
    await square.press("Enter");
    await matches(".heat-tip");
  }

  await tab("Stats");
  await page.locator(".duels-cell").first().click();
  const watch = page.locator(".duels-watch:has(.duels-watch-tip)").first();
  await watch.hover();
  await matches(".duels-watch-tip:visible");
  await tab("Economy");
  await button("Full buy: what it means").hover();
  await matches(".buy-levels-card");
  await page.locator(".economy-round").first().hover();
  await matches(".economy-tip");

  await tab("Replay");
  await button("Take a snapshot").hover();
  await matches(".snapshot-camera:not(.ask-pencil) .snapshot-tip");
  const pencil = button("Highlight something to ask about");
  await pencil.hover();
  await matches(".ask-pencil .snapshot-tip");
  await pencil.click();
  const site = page.locator(".map-site-letter").filter({ hasText: /^B$/ });
  await expect(site).toBeVisible();
  const box = (await site.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2 - 24, box.y + box.height / 2 - 24);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 24, box.y + box.height / 2 + 24, { steps: 6 });
  await page.mouse.up();
  await matches(".ask-composer");
});

test("on a phone the settings stay beside their gear while the page scrolls, and close when it is gone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(game);
  const settings = await openSettings(page);
  const gear = page.getByRole("button", { name: "Settings", exact: true });
  const apart = async () => {
    const button = (await gear.boundingBox())!;
    const box = (await settings.boundingBox())!;
    return box.y + box.height <= button.y || button.y + button.height <= box.y;
  };
  expect(await apart()).toBe(true);
  for (const by of [120, 110]) {
    const before = (await gear.boundingBox())!.y;
    await page.evaluate(distance => window.scrollBy(0, distance), by);
    await expect.poll(async () => (await gear.boundingBox())!.y).toBeLessThan(before - 50);
    await expect.poll(apart).toBe(true);
  }
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(async () => {
    const button = (await gear.boundingBox())!;
    return button.y + button.height > 0 || await settings.isHidden();
  }).toBe(true);
});

test("the wheel over Sort and filter never moves the page behind it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.goto("/my-team");
  await page.getByRole("button", { name: "Sort and filter" }).click();
  const panel = page.locator(".my-team-filters .my-team-panel");
  await expect(panel).toBeVisible();
  const left = () => panel.evaluate((element) => Math.round(element.scrollHeight - element.clientHeight - element.scrollTop));
  expect(await left()).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeGreaterThan(0);
  const start = await page.evaluate(() => window.scrollY);
  const box = (await panel.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.wheel(0, 2000);
  await expect.poll(left).toBe(0);
  // The browser keeps one turn of the wheel in one place. The next one could go on to the page.
  await page.waitForTimeout(700);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.scrollY)).toBe(start);
});
