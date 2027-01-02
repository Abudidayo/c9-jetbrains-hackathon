import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./support/session";

const game = "ex2-open.1.ascent";
const review = `/library/games/${game}`;
const economyPath = `**/api/games/${game}/stats/economy`;
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

test("66: an incomplete Economy reply shows a retry and leaves Replay usable", async ({ page }) => {
  await signIn(page);
  await page.route(economyPath, route => route.fulfill({ json: {} }));
  await page.goto(review);
  await tab(page, "Stats").click();
  await tab(page, "Economy").click();
  const alert = page.getByRole("alert").filter({ hasText: "unreadable response" });
  await expect(alert.first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Library", exact: true })).toBeVisible();
  await tab(page, "Replay").click();
  await expect(page.getByRole("region", { name: "Replay map" })).toBeVisible();
  await tab(page, "Stats").click();
  await page.unroute(economyPath);
  const retry = page.locator(".stats-panel").getByRole("button", { name: "Try again" });
  await retry.click();
  await expect(page.locator(".economy-chart-part")).toBeVisible();
});

test("69: Economy distinguishes missing buys from missing rounds", async ({ page }) => {
  await signIn(page);
  await page.route(economyPath, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), buys: [] } });
  });
  await page.goto(review);
  await tab(page, "Stats").click();
  await tab(page, "Economy").click();
  await expect(page.getByRole("region", { name: "Round player" })).toBeVisible();
  const notice = page.getByText("No buys were recorded for this game.", { exact: true });
  await expect(notice).toBeVisible();
});
