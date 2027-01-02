import { expect, test } from "@playwright/test";
import { useInvented } from "./support/invented";
import { signIn } from "./support/session";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("a game opened from far down a list shows its map", async ({ page }) => {
  await useInvented(page);
  await signIn(page);
  await page.goto("/library");
  const card = page.locator("a.game-card").first();
  const map = page.locator(".map-board");
  // Once through, so the game is ready as soon as it is opened the next time.
  await card.click();
  await expect(map).toBeVisible();
  await page.goBack();
  await expect(card).toBeVisible();
  await page.addStyleTag({ content: ".app-main { padding-bottom: 2000px !important; }" });
  await page.evaluate(() => window.scrollTo(0, 500));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(500);
  // The card itself is out of sight, and a coach who taps one further down lands on the same page.
  await card.evaluate((link: HTMLElement) => link.click());
  await expect(map).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(map).toBeInViewport({ ratio: 0.9 });
  await page.unrouteAll({ behavior: "wait" });
});
