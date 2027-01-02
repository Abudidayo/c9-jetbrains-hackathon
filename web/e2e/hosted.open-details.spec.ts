import { expect, test, type Page } from "@playwright/test";

const game = "/library/games/showmatch.1.ascent";
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });

/** Whether a tap in the middle of each element lands on it, and not on something drawn over it. What its own list has
 *  scrolled away is left out. */
const reachable = (page: Page, selector: string) => page.locator(selector).evaluateAll((items) => items.flatMap((item) => {
  const box = item.getBoundingClientRect();
  const list = item.parentElement!.getBoundingClientRect();
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  return y > list.top && y < list.bottom ? [item.contains(document.elementFromPoint(x, y))] : [];
}));

test("a setting changed in one tab stays when another tab changes one", async ({ context, page }) => {
  const other = await context.newPage();
  for (const each of [page, other]) {
    await each.goto(game);
    await button(each, "Settings").click();
  }
  await page.getByRole("switch", { name: "Autoplay next round" }).click();
  await expect(other.getByRole("switch", { name: "Autoplay next round" })).not.toBeChecked();
  await other.getByRole("switch", { name: "Kills on the bar" }).click();
  await page.reload();
  await button(page, "Settings").click();
  await expect(page.getByRole("switch", { name: "Autoplay next round" })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "Kills on the bar" })).not.toBeChecked();
});

test("a stack's list doesn't open by itself when the coach comes back to its team", async ({ page }) => {
  await page.goto(game);
  await tab(page, "Utility").click();
  await page.locator(".utility-mark[aria-expanded]").first().click();
  const list = page.locator(".utility-uses");
  await expect(list).toBeVisible();
  const teams = page.locator(".utility-teams button");
  const first = await teams.evaluateAll((items) => items.findIndex((item) => item.getAttribute("aria-pressed") === "true"));
  await teams.nth(1 - first).click();
  await expect(list).toHaveCount(0);
  await teams.nth(first).click();
  await expect(page.locator(".utility-mark[aria-expanded]").first()).toBeVisible();
  await expect(list).toHaveCount(0);
});

test.describe("by touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

  test("little homie doesn't cover a stack's list", async ({ page }) => {
    await page.goto(game);
    await tab(page, "Utility").tap();
    await page.locator(".utility-mark[aria-expanded]").first().tap();
    await expect(page.locator(".utility-uses button").first()).toBeVisible();
    const box = (await page.locator(".utility-uses").boundingBox())!;
    const dock = (await page.locator(".ask-dock").boundingBox())!;
    // Worth checking only while they meet, as on this phone.
    expect(box.x + box.width > dock.x && box.y + box.height > dock.y && box.y < dock.y + dock.height).toBe(true);
    await expect.poll(() => reachable(page, ".utility-uses button")).not.toContain(false);
  });

  for (const height of [844, 600]) {
    test(`Save is in sight on a roster's snapshot, ${height} high`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height });
      await page.goto(game);
      await button(page, /^Snapshot: .* players$/).first().tap();
      const note = page.getByRole("dialog");
      const save = note.getByRole("button", { name: "Save to Evaluation" });
      await expect(save).toBeInViewport({ ratio: 1 });
      await expect.poll(() => reachable(page, ".snapshot-note-foot button")).not.toContain(false);
      // The words being typed stay above the buttons, however long the note gets.
      await note.getByRole("textbox", { name: "Note" }).fill("One line of the note.\n".repeat(30));
      await page.keyboard.press("End");
      await page.keyboard.type("Last");
      await expect(save).toBeInViewport({ ratio: 1 });
    });
  }

  test("a square's details close on another layer and when the phone is turned", async ({ page }) => {
    await page.goto(game);
    await tab(page, "Heatmap").tap();
    await button(page, "Deaths").tap();
    await expect(page.locator(".heat-target").first().or(page.getByText("Heat needs the map picture"))).toBeAttached();
    test.skip(await page.locator(".heat-target").count() === 0, "The map's picture is not installed, so there is no heat");
    const tip = page.locator(".heat-tip");
    const tapSquare = async () => {
      await page.locator(".heat-target").first().scrollIntoViewIfNeeded();
      const square = (await page.locator(".heat-target").first().boundingBox())!;
      await page.touchscreen.tap(square.x + square.width / 2, square.y + square.height / 2);
      await expect(tip).toBeVisible();
    };
    await tapSquare();
    await button(page, "Positions").tap();
    await expect(tip).toHaveCount(0);
    await button(page, "Deaths").tap();
    await expect(page.locator(".heat-target").first()).toBeAttached();
    await expect(tip).toHaveCount(0);

    await tapSquare();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(tip).toHaveCount(0);
  });
});

test("what is told by colour keeps it where the browser picks the colours", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto(`${game}?round=7&seconds=47`);
  const fill = (selector: string) => page.locator(selector).first().evaluate((item) => getComputedStyle(item).backgroundColor);
  await expect(page.locator(".round-player-track")).toBeAttached();
  expect(await fill(".round-player-handle")).not.toBe(await fill(".round-player-bar"));
  expect(await fill(".round-player-fill")).not.toBe(await fill(".round-player-bar"));
  await tab(page, "Utility").click();
  // The ability's white picture, on a disc that stays dark.
  await expect(page.locator(".utility-mark").first()).toBeVisible();
  for (const disc of [".utility-mark", ".utility-swatch"]) expect(await fill(disc)).not.toBe("rgb(255, 255, 255)");
  await tab(page, "Heatmap").click();
  await expect(page.locator(".heat-legend i, .heat-places").first()).toBeAttached();
});
