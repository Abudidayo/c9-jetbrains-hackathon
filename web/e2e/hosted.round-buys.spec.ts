import { expect, test, type Page } from "@playwright/test";

/**
 * A round's buys over its chip on the round bar (D-057), on the invented full match. The card sits above the bar, inside
 * the window, with the next chip still reachable.
 */
const GAME = "/library/games/showmatch.1.ascent";

async function checkCardPlace(page: Page) {
  const card = page.locator(".round-buy-card");
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  const rounds = (await page.locator(".review-rounds").boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(rounds.y);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
}

for (const width of [1280, 1640]) {
  test(`hovering rounds shows each round's buys at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(GAME);
    const chip = (number: number) => page.locator(".review-round").filter({ hasText: new RegExp(`^${number}$`) }).first();
    // The invented full match has Cloud9 on a full buy in round 5 and on an eco in round 8.
    await expect(chip(5)).toHaveAttribute("data-buy", "full");
    await expect(chip(8)).toHaveAttribute("data-buy", "eco");
    await expect(chip(1)).not.toHaveAttribute("data-buy");

    await chip(5).hover();
    const card = page.locator(".round-buy-card");
    await expect(card).toContainText("Round 5");
    await expect(card.locator(".round-buy-team-block").first()).toContainText("Cloud9");
    await expect(card).toContainText(/Ult (ready|\d+\/\d+)/);
    await checkCardPlace(page);
    const ultimate = card.locator(".economy-ult").first();
    await ultimate.hover();
    await expect(ultimate).toHaveAttribute("title", /Ultimate|ultimate/);
    await expect(ultimate).toBeVisible();
    await chip(6).hover();
    await expect(card).toContainText("Round 6");
    await page.mouse.move(0, 0);
    await expect(card).toBeHidden();
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a tap shows the round's buys until the next tap elsewhere", async ({ page }) => {
    await page.goto(GAME);
    const chip = page.locator(".review-round").filter({ hasText: /^5$/ }).first();
    await chip.scrollIntoViewIfNeeded();
    await chip.tap();
    await expect(page.locator(".round-buy-card")).toContainText("Round 5");
    await checkCardPlace(page);
    await page.locator(".review-legend").tap();
    await expect(page.locator(".round-buy-card")).toBeHidden();
  });
});

test("keyboard users can inspect the player tables and return to the round", async ({ page }) => {
  await page.goto(GAME);
  const chip = page.getByRole("radio", { name: /^Round 5,/ });
  await chip.focus();
  await chip.press("Enter");
  const card = page.getByRole("region", { name: "Round 5 player loadouts" });
  await expect(card).toBeFocused();
  await expect(chip).toHaveAttribute("aria-details", (await card.getAttribute("id"))!);
  await expect(card.getByRole("table")).toHaveCount(2);
  await expect(card.getByRole("rowheader")).toHaveCount(10);
  // The pointer crossing another round must leave the keyboard reader's card and return target intact.
  await page.locator(".review-round").filter({ hasText: /^6$/ }).first().hover();
  await expect(card).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(chip).toBeFocused();
  await expect(card).toBeHidden();
});

test("a blocked full buy retains its glow in Pick rounds", async ({ page }) => {
  await page.goto(GAME);
  await page.getByRole("tab", { name: "Heatmap" }).click();
  await page.getByRole("button", { name: "Pick rounds" }).click();
  const chip = page.locator('.review-pick[data-blocked][data-buy="full"]').first();
  await expect(chip.locator("span")).not.toHaveCSS("box-shadow", "none");
  await chip.hover();
  await expect(page.locator(".round-buy-blocked")).toContainText("Can't be picked");
});

test.describe("small devices", () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const [width, height] of [[375, 667], [667, 375]]) {
    test(`both rosters are reachable at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(GAME);
      const chip = page.locator(".review-round").filter({ hasText: /^5$/ }).first();
      await chip.tap();
      const card = page.locator(".round-buy-card");
      await expect(card.locator(".economy-player")).toHaveCount(10);
      await checkCardPlace(page);
      await expect(card.locator(".economy-player :is(img, i)").first()).toBeVisible();
      const last = card.locator(".economy-player").last();
      await expect(card).toHaveCSS("overflow-y", "auto");
      await card.evaluate(node => { node.scrollTop = node.scrollHeight; });
      await expect(last).toBeInViewport({ ratio: 1 });
      await last.tap();
      await expect(card).toBeVisible();
    });
  }
});
