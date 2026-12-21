import { expect, test } from "@playwright/test";

test("dragging a Vision handle left near the top edge turns the cone left throughout", async ({ page }) => {
  await page.goto("/library/games/practice.1.ascent");
  await expect(page.getByRole("list", { name: "Events in this round" })).toBeVisible();
  const tools = page.getByRole("group", { name: "Draw on the map" });
  await tools.getByRole("button", { name: "Vision" }).click();
  const board = (await page.getByRole("group", { name: "Drawing area" }).boundingBox())!;
  const x = board.x + board.width / 3;
  await page.mouse.click(x, board.y + 20);
  await tools.getByRole("button", { name: "Move" }).click();
  const slider = page.getByRole("slider", { name: "Aim Vision" });
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
  const box = (await slider.boundingBox())!;
  const start = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  expect(start).toBeGreaterThan(x + 40);
  await page.mouse.move(start, y);
  await page.mouse.down();
  await page.mouse.move(start - 24, y, { steps: 4 });
  const halfway = Number(await slider.getAttribute("aria-valuenow"));
  expect(halfway).toBeGreaterThan(270);
  expect(halfway).toBeLessThan(360);
  await page.mouse.move(start - 48, y, { steps: 4 });
  await page.mouse.up();
  const final = Number(await slider.getAttribute("aria-valuenow"));
  expect(final).toBeGreaterThan(270);
  expect(final).toBeLessThan(halfway);
});
