import { expect, test, type Page } from "@playwright/test";
import { roundLoaded } from "./support/roundPlayer";

const game = "/library/games/showmatch.1.ascent";
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

/**
 * What Safari would draw in the map's top left corner: HTML inside the board that has a layer of its own, as it does
 * once it is positioned, see-through, filtered, moved or scrolled. These checks run in Chromium, which draws it in the
 * right place, so they read the styles.
 */
const misplacedInSafari = (page: Page) => page.locator(".map-board foreignObject").evaluateAll((objects) =>
  [...new Set(objects.flatMap((object) => [object, ...object.querySelectorAll("*")].flatMap((element) => {
    const style = getComputedStyle(element);
    // Inside a picture of its own, such as an icon, SVG is drawn in place.
    if (element !== object && element instanceof SVGElement && !(element instanceof SVGSVGElement)) return [];
    const why = Object.entries({
      position: style.position !== "static", opacity: style.opacity !== "1", filter: style.filter !== "none",
      transform: style.transform !== "none" && element !== object, "clip-path": style.clipPath !== "none",
      mask: style.maskImage !== "none", blend: style.mixBlendMode !== "normal", isolation: style.isolation !== "auto",
      "will-change": style.willChange !== "auto", scroll: /auto|scroll/.test(style.overflowX + style.overflowY),
    }).filter(([, found]) => found).map(([name]) => name);
    return why.length ? [`${element.getAttribute("class") ?? element.tagName}: ${why.join(", ")}`] : [];
  })))]);

// Marks come and go while a round loads, and one just taken away has no styles to read.
const nothingMisplaced = (page: Page) => expect.poll(() => misplacedInSafari(page)).toEqual([]);

test("nothing drawn on the map has a layer Safari would misplace", async ({ page }) => {
  await page.goto(`${game}?round=5&seconds=62`);
  await roundLoaded(page);
  await expect(page.locator(".map-player")).toHaveCount(10);
  await expect(page.locator(".map-carrier")).toHaveCount(1);
  await expect(page.locator(".cast-chip").first()).toBeVisible();
  await nothingMisplaced(page);

  await tab(page, "Stats").click();
  await page.getByRole("tabpanel").locator("table button").first().click();
  await expect(page.locator(".stats-kill-dead").first()).toBeVisible();
  await nothingMisplaced(page);

  await tab(page, "Utility").click();
  await page.locator(".utility-mark[aria-expanded]").first().click();
  await expect(page.locator(".utility-uses")).toBeVisible();
  await nothingMisplaced(page);
});

test("a stack's list stays beside its mark when the window changes", async ({ page }) => {
  await page.goto(game);
  await tab(page, "Utility").click();
  const stack = page.locator(".utility-mark[aria-expanded]").first();
  await stack.click();
  const list = page.locator(".utility-uses");
  await expect(list.getByRole("button").first()).toBeFocused();
  for (const [width, height] of [[1440, 900], [1100, 700], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => {
      const [mark, box, board] = [await stack.boundingBox(), await list.boundingBox(), await page.locator(".map-board").boundingBox()];
      if (!mark || !box || !board) return "not drawn";
      const across = Math.max(box.x - (mark.x + mark.width), mark.x - (box.x + box.width));
      const down = Math.max(box.y - (mark.y + mark.height), mark.y - (box.y + box.height));
      const inside = box.x >= board.x - 1 && box.x + box.width <= board.x + board.width + 1;
      return inside && Math.max(across, down) >= 0 && Math.max(across, down) < 12;
    }, { message: `${width} by ${height}` }).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(stack).toBeFocused();
});

test("zoomed in, a stack's list stays beside its mark and nothing is misplaced", async ({ page }) => {
  await page.goto(game);
  await tab(page, "Utility").click();
  const stack = page.locator(".utility-mark[aria-expanded]").first();
  await stack.click();
  const list = page.locator(".utility-uses");
  await expect(list).toBeVisible();
  const gap = async () => {
    const [mark, box] = [await stack.boundingBox(), await list.boundingBox()];
    if (!mark || !box) return Infinity;
    return Math.max(box.x - (mark.x + mark.width), mark.x - (box.x + box.width),
      box.y - (mark.y + mark.height), mark.y - (box.y + box.height));
  };
  const mark = (await stack.boundingBox())!;
  await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2);
  const before = await page.locator(".review-map .map-board").getAttribute("viewBox");
  for (let step = 0; step < 4; step += 1) {
    await page.mouse.wheel(0, -120);
    await expect.poll(async () => { const now = await gap(); return now >= 0 && now < 16; }, { message: `step ${step}` }).toBe(true);
  }
  expect(await page.locator(".review-map .map-board").getAttribute("viewBox")).not.toBe(before);
  await nothingMisplaced(page);
});
