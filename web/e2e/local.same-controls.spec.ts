import { expect, test, type Locator, type Page } from "@playwright/test";
import { roundLoaded } from "./support/roundPlayer";
import { signIn } from "./support/session";

/** Buttons that do the same thing look and answer the mouse the same way, on the invented full match. */
const game = "/library/games/showmatch.1.ascent?round=7&seconds=47";

test.beforeEach(async ({ page }) => {
  // The pop-ups grow in as they open: without that their buttons are measured at their full size.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
});

const button = (page: Page | Locator, name: string) => page.getByRole("button", { name, exact: true }).first();
const paint = (target: Locator) => target.evaluate(element => {
  const style = getComputedStyle(element);
  return `${style.color} ${style.backgroundColor}`;
});

/** What a button looks like away from the mouse and under it. */
async function underMouse(page: Page, target: Locator) {
  await page.mouse.move(2, 450);
  const away = await paint(target);
  await target.hover();
  await expect.poll(() => paint(target)).not.toBe(away);
  // Read once the change has finished: some buttons change over .15 seconds.
  await page.waitForTimeout(250);
  return { away, over: await paint(target) };
}

test("the question box's close button is the snapshot note's: 32 pixels, lighter under the mouse", async ({ page }) => {
  await page.goto(game);
  await roundLoaded(page);
  await button(page, "Highlight something to ask about").click();
  await page.keyboard.press("Enter");
  const askClose = button(page.getByRole("dialog", { name: /^Ask about/ }), "Close");
  const askBox = await askClose.boundingBox();
  const ask = await underMouse(page, askClose);
  await page.keyboard.press("Escape");

  await button(page, "Take a snapshot").click();
  await page.keyboard.press("Enter");
  const noteClose = page.locator(".snapshot-note").getByRole("button", { name: "Close" });
  const noteBox = await noteClose.boundingBox();
  const note = await underMouse(page, noteClose);

  expect([askBox?.width, askBox?.height]).toEqual([noteBox?.width, noteBox?.height]);
  expect([askBox?.width, askBox?.height]).toEqual([32, 32]);
  expect(ask).toEqual(note);
});

test("Add text, Cancel and Try loading again change under the mouse", async ({ page }) => {
  let failing = true;
  await page.route("**/api/work/games/*/drawings", route => failing ? route.fulfill({ status: 500, json: {} }) : route.fallback());
  await page.goto(game);
  await roundLoaded(page);
  const retry = button(page, "Try loading again");
  await underMouse(page, retry);
  failing = false;
  await retry.click();
  await expect(retry).toBeHidden();

  await button(page, "Text").click();
  const board = await page.locator(".review-map .map-board").first().boundingBox();
  await page.mouse.click(board!.x + board!.width / 2, board!.y + board!.height / 2);
  await expect(page.getByRole("textbox", { name: "Map text" })).toBeFocused();
  await underMouse(page, button(page, "Add text"));
  await underMouse(page, button(page, "Cancel"));
});
