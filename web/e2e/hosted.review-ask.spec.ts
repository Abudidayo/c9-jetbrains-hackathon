import { expect, test, type Page } from "@playwright/test";
import { askField, bounds, drag, frame, homie, openReview, picture } from "./support/reviewTools";

const noOverlap = (a: Awaited<ReturnType<typeof bounds>>, b: Awaited<ReturnType<typeof bounds>>) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

async function highlightSite(page: Page) {
  await page.getByRole("button", { name: "Highlight something to ask about" }).click();
  const site = await bounds(frame(page).locator(".map-site-letter", { hasText: /^B$/ }));
  const x = site.x + site.width / 2;
  const y = site.y + site.height / 2;
  await drag(page, x - 24, y - 24, x + 24, y + 24);
  const composer = page.getByRole("dialog", { name: "Ask about B Site" });
  await expect(composer).toBeVisible();
  return composer;
}

test.use({ reducedMotion: "reduce" });

for (const resize of [false, true]) {
  test(`the pencil box stays clear of the site ${resize ? "after resizing" : "on a phone"}`, async ({ page }) => {
    await openReview(page, resize ? 1440 : 390);
    const composer = await highlightSite(page);
    if (resize) await page.setViewportSize({ width: 390, height: 900 });
    const outline = frame(page).locator(".ask-highlight-box");
    await expect.poll(async () => noOverlap(await bounds(composer), await bounds(outline))).toBe(true);
    await picture(page, `26-${resize ? "resized" : "phone"}`);
  });
}

for (const fromPencil of [false, true]) {
  test(`Ask focuses a visible field on a phone from ${fromPencil ? "the pencil" : "little homie"}`, async ({ page }) => {
    await page.route("**/api/games/*/ask", () => {});
    await openReview(page, 390, 600);
    if (fromPencil) {
      const composer = await highlightSite(page);
      await composer.getByRole("textbox").fill("How do they hold B?");
      await composer.getByRole("textbox").press("Enter");
    } else {
      await homie(page).click();
    }
    await expect(askField(page)).toBeFocused();
    await picture(page, `27-${fromPencil ? "pencil" : "homie"}`);
    await expect(askField(page)).toBeInViewport({ ratio: 1 });
  });
}

test("opening Ask on a wide screen keeps the page in place", async ({ page }) => {
  await openReview(page);
  const before = await page.evaluate(() => scrollY);
  await homie(page).click();
  await expect(askField(page)).toBeFocused();
  await expect(askField(page)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(before);
});
