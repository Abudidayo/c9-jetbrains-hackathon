import { expect, type Locator, type Page } from "@playwright/test";
import { roundLoaded } from "./roundPlayer";

const game = "/library/games/showmatch.1.ascent";
export const homie = (page: Page) => page.getByRole("button", { name: "Ask little homie" });
export const askField = (page: Page) => page.getByRole("textbox", { name: "Ask a question" });
export const frame = (page: Page) => page.locator(".review-map");
export const bounds = async (locator: Locator) => (await locator.boundingBox())!;
export async function picture(page: Page, name: string) {
  const folder = process.env.REVIEW_FIX_SHOTS;
  const phase = process.env.REVIEW_FIX_PHASE;
  if (folder && phase) await page.screenshot({ path: `${folder}/draw-ask-${name}-${phase}.png`, animations: "disabled" });
}

export async function openReview(page: Page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto(game);
  await roundLoaded(page);
  await expect(page.locator(".review-map .map-player").first()).toBeVisible();
}

export async function drag(page: Page, x: number, y: number, toX: number, toY: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(toX, toY, { steps: 6 });
  await page.mouse.up();
}
