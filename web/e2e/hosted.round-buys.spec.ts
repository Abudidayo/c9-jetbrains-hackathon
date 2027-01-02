import { expect, test, type Page } from "@playwright/test";

import { openRounds, roundButton, roundChip, roundLoaded } from "./support/roundPlayer";

/**
 * A round's buys by its chip in the round player's list of rounds (D-057), on the invented full match. The card sits
 * above the list, or below it where there is more room, inside the window, with every chip still reachable.
 */
const GAME = "/library/games/showmatch.1.ascent";

async function checkCardPlace(page: Page) {
  const card = page.locator(".round-buy-card");
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  const list = (await page.getByRole("dialog", { name: "Rounds" }).boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height <= list.y || box.y >= list.y + list.height, "the card covers the list").toBe(true);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(box.y + box.height).toBeLessThanOrEqual(height);
}

for (const width of [1280, 1640]) {
  test(`hovering rounds shows each round's buys at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(GAME);
    // The invented full match has Cloud9 on a full buy in round 5 and on an eco in round 8.
    await expect(await roundChip(page, 5)).toHaveAttribute("data-buy", "full");
    await expect(await roundChip(page, 8)).toHaveAttribute("data-buy", "eco");
    await expect(await roundChip(page, 1)).not.toHaveAttribute("data-buy");

    const five = await roundChip(page, 5);
    await five.hover();
    const card = page.locator(".round-buy-card");
    await expect(card).toContainText("Round 5");
    // Face to face: the coach's team on the left, one row for each pair of players.
    await expect(card.locator(".round-buy-team").first()).toContainText("Cloud9");
    await expect(card.locator(".round-buy-row")).toHaveCount(5);
    await checkCardPlace(page);
    const ultimate = card.locator(".round-buy-ult").first();
    await ultimate.hover();
    await expect(page.locator(".round-buy-tip")).toContainText(/ultimate/i);
    await expect(ultimate).toBeVisible();
    await (await roundChip(page, 6)).hover();
    await expect(card).toContainText("Round 6");
    await page.mouse.move(0, 0);
    await expect(card).toBeHidden();
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a tap shows the round's buys until the next tap elsewhere", async ({ page }) => {
    await page.goto(GAME);
    const chip = await roundChip(page, 5);
    await chip.tap();
    await expect(page.locator(".round-buy-card")).toContainText("Round 5");
    await checkCardPlace(page);
    await page.locator(".round-player-key").tap();
    await expect(page.locator(".round-buy-card")).toBeHidden();
  });

  test("the round's buys leave the round button free as the page scrolls", async ({ page }) => {
    await page.goto(GAME);
    await roundLoaded(page);
    await (await roundChip(page, 5)).tap();
    await expect(page.locator(".round-buy-row")).toHaveCount(5);
    for (const top of [0, 100, 200, 300, 400]) {
      await page.evaluate((y) => window.scrollTo(0, y), top);
      await expect.poll(() => page.evaluate(() => {
        const [card, list, button] = [".round-buy-card", ".review-pop", ".round-player-round"]
          .map((name) => document.querySelector(name)!.getBoundingClientRect());
        const clear = (other: DOMRect) => card.bottom <= other.top || card.top >= other.bottom;
        return clear(list) && clear(button) && Math.abs(list.top > button.top ? list.top - button.bottom : button.top - list.bottom) < 10;
      }), { message: `scrolled to ${top}` }).toBe(true);
    }
  });

  test("the round's buys stay as the page scrolls under the place that was tapped", async ({ page }) => {
    await page.goto(GAME);
    await roundLoaded(page);
    const chip = await roundChip(page, 5);
    const box = (await chip.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await chip.tap();
    const card = page.locator(".round-buy-card");
    await expect(card.locator(".round-buy-row")).toHaveCount(5);
    for (const top of [100, 200, 300, 400, 0]) {
      await page.evaluate((to) => window.scrollTo(0, to), top);
      // Chrome on Linux leaves a mouse where the finger was, and hovers what comes under it.
      await page.mouse.move(x, y);
      await page.waitForTimeout(350); // Longer than the card waits before it goes.
      await expect(card, `scrolled to ${top}`).toContainText("Round 5");
      await expect(page.locator(".round-buy-tip")).toHaveCount(0);
    }
  });

  test("the round's buys stay as the page scrolls them past a resting mouse", async ({ page }) => {
    await page.goto(GAME);
    await roundLoaded(page);
    const chip = await roundChip(page, 5);
    const button = (await roundButton(page).boundingBox())!;
    await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2);
    await chip.tap();
    const card = page.locator(".round-buy-card");
    await expect(card.locator(".round-buy-row")).toHaveCount(5);
    for (const top of [100, 200, 300, 400]) {
      await page.evaluate((to) => window.scrollTo(0, to), top);
      await page.waitForTimeout(350); // Longer than the card waits before it goes.
      await expect(card, `scrolled to ${top}`).toContainText("Round 5");
    }
  });
});

test("keyboard users can read the players and return to the round", async ({ page }) => {
  await page.goto(GAME);
  const chip = (await openRounds(page)).getByRole("radio", { name: /^Round 5,/ });
  await chip.focus();
  await chip.press("Enter");
  const card = page.getByRole("region", { name: "Round 5 player loadouts" });
  await expect(card).toBeFocused();
  await expect(chip).toHaveAttribute("aria-details", (await card.getAttribute("id"))!);
  await expect(card.locator(".round-buy-row")).toHaveCount(5);
  // The pointer crossing another round must leave the keyboard reader's card and return target intact.
  await (await roundChip(page, 6)).hover();
  await expect(card).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(chip).toBeFocused();
  await expect(card).toBeHidden();
  // The list of rounds is still open.
  await expect(page.getByRole("dialog", { name: "Rounds" })).toBeVisible();
});

test("Pick rounds opens the rounds pop-up, where a round that can't be picked is plainly off and still shows its buys", async ({ page }) => {
  await page.goto(GAME);
  await page.getByRole("tab", { name: "Heatmap" }).click();
  await page.getByRole("button", { name: "Pick rounds" }).click();
  const pop = page.getByRole("dialog", { name: "Pick rounds" });
  await expect(pop).toBeVisible();
  // No glow and no dashed box: an off round has no fill and a faint number.
  const blocked = pop.locator(".review-round[data-blocked]").first();
  await expect(blocked.locator("span")).toHaveCSS("box-shadow", "none");
  await expect(blocked.locator("span")).toHaveCSS("outline-style", "none");
  await expect(blocked.locator("span")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await blocked.hover();
  await expect(page.locator(".round-buy-blocked")).toContainText("Can't be picked");
  // A picked round is filled in bone, as the chosen round is, and the pop-up stays open.
  const open = pop.locator(".review-round:not([data-blocked])").first();
  await open.click();
  await expect(open.locator("span")).toHaveCSS("background-color", "rgb(236, 232, 225)");
  await expect(pop).toBeVisible();
  await expect(page.getByRole("region", { name: "Round player" }).getByRole("button", { name: "1 round picked" })).toBeVisible();
});

test.describe("small devices", () => {
  test.use({ hasTouch: true, isMobile: true });
  for (const [width, height] of [[375, 667], [667, 375]]) {
    test(`both rosters are reachable at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(GAME);
      await roundLoaded(page);
      // With the player in the middle, the list leaves more room below it than above on a phone held upright. Sideways
      // the list can fill the window and leave no room at all, but not from here.
      await roundButton(page).evaluate(node => node.scrollIntoView({ block: "center" }));
      const chip = await roundChip(page, 5);
      await chip.tap();
      const card = page.locator(".round-buy-card");
      await expect(card.locator(".round-buy-side")).toHaveCount(10);
      await checkCardPlace(page);
      await expect(card.locator(".round-buy-face").first()).toBeVisible();
      const last = card.locator(".round-buy-row").last();
      await expect(card).toHaveCSS("overflow-y", "auto");
      await card.evaluate(node => { node.scrollTop = node.scrollHeight; });
      await expect(last).toBeInViewport({ ratio: 1 });
      await last.tap();
      await expect(card).toBeVisible();
    });
  }
});
