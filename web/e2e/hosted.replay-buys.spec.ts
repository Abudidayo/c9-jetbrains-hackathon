import { expect, test } from "@playwright/test";
import { roundChip } from "./support/roundPlayer";

const game = "/library/games/showmatch.1.ascent";

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a tapped buy card closes when rotation leaves too little room for a loadout", async ({ page }) => {
    await page.goto(`${game}?round=7&seconds=47`);
    const chip = await roundChip(page, 5);
    await chip.tap();
    const card = page.locator(".round-buy-card");
    await expect(card).toBeVisible();
    await expect(card.locator(".round-buy-row")).toHaveCount(5);
    await page.setViewportSize({ width: 667, height: 375 });
    const list = page.getByRole("dialog", { name: "Rounds" });
    await expect(card).toBeHidden();
    await expect(list).toBeVisible();
  });

  test("an open buy card follows its round when there is room above the list", async ({ page }) => {
    await page.goto(`${game}?round=7&seconds=47`);
    await (await roundChip(page, 5)).tap();
    const card = page.locator(".round-buy-card");
    await expect(card.locator(".round-buy-row")).toHaveCount(5);
    await page.setViewportSize({ width: 840, height: 667 });
    const list = page.getByRole("dialog", { name: "Rounds" });
    await expect.poll(async () => {
      const box = await card.boundingBox();
      const popup = await list.boundingBox();
      return Boolean(box && popup && box.y >= 0 && box.y + box.height <= popup.y);
    }).toBe(true);
  });
});
