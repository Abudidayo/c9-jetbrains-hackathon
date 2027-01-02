import { expect, test } from "@playwright/test";
import { openSettings, roundLoaded } from "./support/roundPlayer";

test("the clock stays clear of the speed button on narrow screens", async ({ page }) => {
  await page.route("**/api/games/showmatch.1.ascent", async (route) => {
    const response = await route.fetch();
    const detail = await response.json();
    // Stretch one invented round so the elapsed clock can show two minute digits.
    const round = detail.rounds[11];
    round.ended_at = new Date(Date.parse(round.started_at) + 754_000).toISOString();
    await route.fulfill({ response, json: detail });
  });
  await page.goto("/library/games/showmatch.1.ascent?round=12");
  await roundLoaded(page);
  await page.evaluate(() => document.fonts.ready);
  const clock = page.locator(".round-player-clock > span").first();
  const fast = page.getByRole("button", { name: /^Fast forward/ });
  const slider = page.getByRole("slider");
  await slider.press("End");
  await expect(clock).toHaveText("12:34");

  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 600 });
    const apart = async () => {
      const speedBox = (await fast.boundingBox())!;
      const clockBox = (await clock.boundingBox())!;
      // The clock may move to a second row where the fonts are a little wider, but nothing covers it.
      const sideBySide = speedBox.x + speedBox.width < clockBox.x;
      const below = speedBox.y + speedBox.height <= clockBox.y;
      expect(sideBySide || below, `speed and clock at ${width}px`).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    };
    await apart();
    for (const speed of ["2x", "4x", ""]) {
      await fast.click();
      await expect(fast).toHaveAccessibleName(speed ? `Fast forward, ${speed}` : "Fast forward");
      await apart();
    }
    const settings = await openSettings(page);
    await settings.getByRole("switch", { name: "Slow motion" }).click();
    await page.keyboard.press("Escape");
    await apart();
    await (await openSettings(page)).getByRole("switch", { name: "Slow motion" }).click();
    await page.keyboard.press("Escape");
  }
});

test("the active header link has a visible mark in forced colours", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/library");
  for (const name of ["Library", "My team"]) {
    const active = page.getByRole("link", { name, exact: true });
    await expect(active).toHaveAttribute("aria-current", "page");
    const mark = await active.evaluate((link) => {
      const marker = getComputedStyle(link, "::after");
      return {
        visible: marker.borderBottomWidth === "2px",
        distinct: marker.borderBottomColor !== getComputedStyle(link.closest("header")!).backgroundColor,
      };
    });
    expect(mark).toEqual({ visible: true, distinct: true });
    if (name === "Library") await page.getByRole("link", { name: "My team", exact: true }).click();
  }
});
