import { expect, test, type Page } from "@playwright/test";

/**
 * A note dragged to the erase area in the map's bottom-left corner is deleted, and Undo brings it back (docs/TESTING.md,
 * "Browser checks"). Invented sample only.
 */
const game = "/library/games/practice.1.ascent";
const shots = process.env.E2E_SHOTS;

async function openMap(page: Page) {
  await page.goto(game);
  await expect(page.getByRole("tab", { name: "Replay" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Events in this round" })).toBeVisible();
  const tools = page.getByRole("group", { name: "Draw on the map" });
  await expect(tools.getByRole("button", { name: "Text" })).toBeEnabled();
  return tools;
}

for (const width of [1280, 1640]) {
  test(`a note dragged to the erase area is deleted at ${width} wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const tools = await openMap(page);
    const surface = page.getByRole("group", { name: "Drawing area" });
    const box = (await surface.boundingBox())!;
    const area = page.locator(".draw-erase");
    const note = page.locator(".draw-map-label span", { hasText: "smoke here" });

    await tools.getByRole("button", { name: "Text" }).click();
    await page.mouse.click(box.x + box.width * .5, box.y + box.height * .4);
    await page.getByRole("textbox", { name: "Map text" }).fill("smoke here");
    await page.keyboard.press("Enter");
    await expect(note).toBeVisible();
    await tools.getByRole("button", { name: "Move" }).click();
    await expect(area).toBeHidden();

    const dock = page.locator(".ask-dock");
    if (width === 1280) {
      const opener = (await page.locator(".ask-opener").boundingBox())!;
      const map = (await page.locator(".review-map").boundingBox())!;
      await page.mouse.move(opener.x + 20, opener.y + 20);
      await page.mouse.down();
      await page.mouse.move(map.x + 5, map.y + map.height - 5, { steps: 6 });
      await page.mouse.up();
    }

    // The movable dock cannot cover the erase area during a drag.
    const label = (await note.boundingBox())!;
    await page.mouse.move(label.x + label.width / 2, label.y + label.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .3, box.y + box.height * .6, { steps: 5 });
    await expect(area).toBeVisible();
    await expect(area).toHaveAttribute("data-over", "false");
    const zone = (await area.boundingBox())!;
    const frame = (await page.locator(".review-map").boundingBox())!;
    expect(zone.x).toBeLessThan(frame.x + frame.width / 4);
    expect(zone.y).toBeGreaterThan(frame.y + frame.height / 2);
    await expect(dock).toBeHidden();
    const blocked = await page.locator(".appearance").first().boundingBox();
    if (blocked) {
      const apart = zone.x + zone.width <= blocked.x || blocked.x + blocked.width <= zone.x
        || zone.y + zone.height <= blocked.y || blocked.y + blocked.height <= zone.y;
      expect(apart, "Appearance is clear of the erase area").toBe(true);
    }
    if (shots) await page.screenshot({ path: `${shots}/carry-${width}.png` });

    await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2, { steps: 5 });
    await expect(area).toHaveAttribute("data-over", "true");
    if (shots) {
      await page.waitForTimeout(250); // The tint fades in.
      await page.screenshot({ path: `${shots}/over-${width}.png` });
    }
    await page.mouse.up();
    await expect(note).toHaveCount(0);
    await expect(dock).toBeVisible();
    await expect(area).toBeHidden();
    await expect(page.locator(".draw-erased")).toHaveText('Erased the note "smoke here". Undo brings it back.');

    await page.getByRole("button", { name: "Undo" }).click();
    await expect(note).toBeVisible();
  });
}

test("a note dropped anywhere else is moved, not deleted", async ({ page }) => {
  const tools = await openMap(page);
  const surface = page.getByRole("group", { name: "Drawing area" });
  const box = (await surface.boundingBox())!;
  const note = page.locator(".draw-map-label span", { hasText: "smoke here" });
  await tools.getByRole("button", { name: "Text" }).click();
  await page.mouse.click(box.x + box.width * .5, box.y + box.height * .4);
  await page.getByRole("textbox", { name: "Map text" }).fill("smoke here");
  await page.keyboard.press("Enter");
  await tools.getByRole("button", { name: "Move" }).click();
  const before = (await note.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .7, box.y + box.height * .3, { steps: 5 });
  await expect(page.locator(".draw-erase")).toHaveAttribute("data-over", "false");
  await page.mouse.up();
  await expect(note).toBeVisible();
  // The note moved up with the pointer (its plate may swap sides of its spot near the edge, so only the height is checked).
  expect((await note.boundingBox())!.y).toBeLessThan(before.y - 20);
  await expect(page.locator(".draw-erase")).toBeHidden();
});
