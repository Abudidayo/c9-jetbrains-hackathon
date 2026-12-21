import { expect, test, type Page } from "@playwright/test";

/**
 * A round's buys over its chip on the round bar (D-057), on the invented full match. The card sits above the bar, inside
 * the window, and the pointer passes through it, so the next round can be hovered.
 */
const GAME = "/library/games/showmatch.1.ascent";

async function checkCardPlace(page: Page) {
  const card = page.locator(".round-buy-card");
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  const rounds = (await page.locator(".review-rounds").boundingBox())!;
  const width = page.viewportSize()!.width;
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
