import { expect, test } from "@playwright/test";

const game = "/library/games/showmatch.1.ascent";

test.use({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

test("a tapped buy level brings its card into view", async ({ page }) => {
  await page.goto(game);
  await page.getByRole("tab", { name: "Stats", exact: true }).tap();
  await page.getByRole("tab", { name: "Economy" }).tap();
  const full = page.getByRole("button", { name: "Full buy: what it means" });
  await full.evaluate((button) => button.scrollIntoView({ block: "end" }));
  await full.tap();
  const card = page.locator(".buy-levels-card[data-open]");
  await expect(card).toBeInViewport({ ratio: 1 });
  await expect(full).toBeInViewport();
});

test("a phone's fields have words large enough that an iPhone doesn't zoom in", async ({ page }) => {
  const small = () => page.locator("input:visible, textarea:visible, select:visible").evaluateAll((fields) => fields
    .filter((field) => !field.matches("[type=checkbox], [type=radio], [type=range]"))
    .map((field) => [field.getAttribute("aria-label") ?? field.id, parseFloat(getComputedStyle(field).fontSize)] as const));
  const check = async (least: number) => {
    await expect.poll(async () => (await small()).length).toBeGreaterThanOrEqual(least);
    expect((await small()).filter(([, size]) => size < 16)).toEqual([]);
  };
  await page.goto("/library");
  await check(1);
  await page.goto(game);
  await page.getByRole("tab", { name: "Ask little homie" }).tap();
  await check(1);
});

test("a tag with many times stays on the map", async ({ page }) => {
  for (const round of [15, 17]) {
    await page.goto(`${game}?round=${round}`);
    await page.getByRole("tab", { name: "Stats", exact: true }).tap();
    await page.getByRole("tab", { name: "Economy" }).tap();
    await expect(page.locator(".stats-kill-tag").filter({ hasText: /,.*,/ }).first()).toBeVisible();
    await expect.poll(() => page.locator(".map-board").evaluate((board) => {
      const { left, right } = board.getBoundingClientRect();
      return [...board.querySelectorAll(".stats-kill-tag")].filter((tag) => {
        const box = tag.getBoundingClientRect();
        return box.left < left || box.right > right;
      }).map((tag) => tag.textContent);
    })).toEqual([]);
  }
});
