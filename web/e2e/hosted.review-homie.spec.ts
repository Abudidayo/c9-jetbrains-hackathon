import { expect, test } from "@playwright/test";
import { askField, bounds, drag, frame, homie, openReview, picture } from "./support/reviewTools";

test.use({ reducedMotion: "reduce" });

test("little homie's thinking bubble fits the map at rest and at each corner", async ({ page }) => {
  await page.route("**/api/games/*/ask", () => {});
  await openReview(page);
  await homie(page).click();
  await askField(page).fill("How do they hold B?");
  await askField(page).press("Enter");
  const art = homie(page).locator(".little-homie");
  await expect(art).toHaveAttribute("data-state", "thinking");

  async function fits() {
    const map = await bounds(frame(page));
    const picture = await art.evaluate(svg => {
      const { x, y, width, height } = (svg as SVGSVGElement).getBBox();
      const matrix = (svg as SVGSVGElement).getScreenCTM()!;
      return { start: new DOMPoint(x, y).matrixTransform(matrix).toJSON(), end: new DOMPoint(x + width, y + height).matrixTransform(matrix).toJSON() };
    });
    return picture.start.x >= map.x && picture.end.x <= map.x + map.width
      && picture.start.y >= map.y && picture.end.y <= map.y + map.height;
  }

  await picture(page, "29-thinking");
  await expect.poll(fits).toBe(true);
  const map = await bounds(frame(page));
  for (const x of [map.x + 1, map.x + map.width - 1]) {
    for (const y of [map.y + 1, map.y + map.height - 1]) {
      const icon = await bounds(homie(page));
      await drag(page, icon.x + icon.width / 2, icon.y + icon.height / 2, x, y);
      await expect(art).toHaveAttribute("data-state", "thinking");
      expect(await fits()).toBe(true);
    }
  }
});
