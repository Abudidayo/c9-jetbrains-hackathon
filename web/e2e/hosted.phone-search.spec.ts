import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });

test("the Library search shows its whole hint on a phone", async ({ page }) => {
  await page.goto("/library");
  const search = page.getByRole("searchbox", { name: "Search games" });
  await expect(search).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    // The hint typed into the field in the hint's own type: the field scrolls when it doesn't fit.
    const overflow = await search.evaluate((input: HTMLInputElement) => {
      const hint = getComputedStyle(input, "::placeholder");
      input.style.setProperty("font-size", hint.fontSize, "important");
      input.style.setProperty("font-weight", hint.fontWeight, "important");
      input.value = input.placeholder;
      const over = input.scrollWidth - input.clientWidth;
      input.value = "";
      input.removeAttribute("style");
      return over;
    });
    expect(overflow, `${width} px`).toBeLessThanOrEqual(0);
  }
});
