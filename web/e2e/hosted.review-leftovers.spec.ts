import { expect, test, type Locator, type Page } from "@playwright/test";

const game = "/library/games/showmatch.1.ascent";
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const evaluation = (page: Page) => page.getByRole("region", { name: "Evaluation", exact: true });
const rounds = (page: Page) => page.getByRole("button", { name: /^Round \d+ of/ });

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`the locked evaluation shows a full keyboard focus ring at ${size.width} px`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(game);
    await tab(page, "Evaluation").click();
    const title = evaluation(page).getByRole("textbox", { name: "Title", exact: true });
    await title.fill("Review notes");
    await evaluation(page).getByRole("button", { name: "Text", exact: true }).click();
    await evaluation(page).getByRole("textbox", { name: "Text", exact: true }).fill("Hold the angle.");
    await evaluation(page).getByRole("button", { name: "Lock in", exact: true }).click();
    await page.keyboard.press("Tab");
    await expect(title).toBeFocused();
    await expect(title).toHaveCSS("outline-style", "solid");
    const roomUnderToolbar = await title.evaluate((element) => {
      const { outlineWidth, outlineOffset } = getComputedStyle(element);
      const toolbar = element.closest(".evaluation-page")!.querySelector(".evaluation-top")!;
      return element.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom
        - parseFloat(outlineWidth) - parseFloat(outlineOffset);
    });
    expect(roomUnderToolbar).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Tab");
    const text = evaluation(page).getByRole("textbox", { name: "Text", exact: true });
    await expect(text).toBeFocused();
    await expect(text).toHaveCSS("outline-style", "solid");
  });
}

test("the Heatmap keeps a closed picker closed when returning to the tab", async ({ page }) => {
  await page.goto(game);
  await tab(page, "Heatmap").click();
  const opener = page.getByRole("button", { name: "Pick rounds", exact: true });
  await opener.click();
  const picker = page.getByRole("dialog", { name: "Pick rounds" });
  const pick = picker.locator('input[type="checkbox"]:not([aria-disabled])').first();
  await pick.check();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await tab(page, "Utility").click();
  await tab(page, "Heatmap").click();
  await expect(picker).toBeHidden();
  await opener.click();
  await expect(picker).toBeVisible();
  await expect(pick).toBeChecked();
});

test("the round picker action buttons keep their fill on hover", async ({ page }) => {
  await page.goto(game);
  await tab(page, "Heatmap").click();
  await page.getByRole("button", { name: "Pick rounds", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Pick rounds" });
  await picker.locator('input[type="checkbox"]:not([aria-disabled])').first().check();
  for (const name of ["All", "Clear"]) {
    const button = picker.getByRole("button", { name, exact: true });
    await button.hover();
    await button.evaluate((el) => Promise.allSettled(el.getAnimations().map((animation) => animation.finished)));
    await expect(button).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  }
});

test("Economy round chips hide the winner but show each team's buy", async ({ page }) => {
  await page.goto(game);
  await tab(page, "Stats").click();
  await tab(page, "Economy").click();
  await expect(page.getByRole("slider", { name: "Time in round" })).toBeHidden();
  await rounds(page).click();
  const picker = page.getByRole("dialog", { name: "Rounds", exact: true });
  const chip = picker.getByRole("radio", { name: "Round 1", exact: true });
  await expect(chip).toBeVisible();
  await expect(chip.locator("..")).not.toHaveAttribute("data-team");
  await chip.hover();
  const buys = page.getByRole("region", { name: "Round 1 player loadouts" });
  await expect(buys).toContainText("Pistol round");
  await expect(buys).not.toContainText(/won|winner/i);
  await expect(picker.getByRole("list", { name: "Team colours" })).toBeHidden();
  await page.keyboard.press("Escape");
  for (const name of ["Replay", "Utility", "Stats"]) {
    await tab(page, name).click();
    if (name === "Stats") await tab(page, "Duels").click();
    await rounds(page).click();
    const result = picker.getByRole("radio", { name: "Round 1, Sentinels", exact: true });
    await expect(result.locator("..")).toHaveAttribute("data-team", "opponent");
    await page.keyboard.press("Escape");
  }
});

for (const height of [600, 844]) {
  test(`the phone brings Evaluation into view at 390 x ${height} without focusing the editor`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height });
    await page.goto(game);
    const button = tab(page, "Evaluation");
    const stats = tab(page, "Stats");
    await stats.focus();
    await stats.press("ArrowRight");
    await expect(button).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await button.click();
    await expect(evaluation(page).getByRole("textbox", { name: "Title", exact: true })).toBeInViewport();
    await expect(button).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  });
}

test("Evaluation does not scroll the desktop page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(game);
  await tab(page, "Evaluation").click();
  await expect(evaluation(page)).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

// A laptop's screen less the browser's bars. Words for screen readers only must not hang below the side panel.
test("scrolling the side panel to its end never moves the page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto(game);
  await page.locator(".review-roster-player").last().waitFor();
  for (const name of ["Replay", "Economy"]) {
    if (name === "Economy") {
      await tab(page, "Stats").click();
      await tab(page, "Economy").click();
    }
    const panel = page.locator(name === "Economy" ? ".stats-panel" : ".review-side").first();
    await expect(panel).toBeVisible();
    await panel.hover();
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 1200);
    await expect.poll(() => panel.evaluate((element) => element.closest(".review-view-panel > *")!.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => [window.scrollY, document.documentElement.scrollHeight - window.innerHeight])).toEqual([0, 0]);
  }
});

test("a missing health reading uses the map's words and fits on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route((url) => url.pathname === "/api/games/showmatch.1.ascent/rounds/1", async (route) => {
    const response = await route.fetch();
    const timeline = await response.json();
    const player = timeline.players[0].player_id;
    for (const sample of timeline.players) {
      if (sample.player_id === player) sample.health = null;
    }
    await route.fulfill({ response, json: timeline });
  });
  await page.goto(game);
  const roster = page.getByRole("complementary", { name: "Round details" });
  const health = roster.locator(".review-roster-health[data-unknown]").first();
  await expect(health).toHaveText("Health not recorded");
  const bounds = (await health.boundingBox())!;
  expect(bounds.x + bounds.width).toBeLessThan(390);
  expect(bounds.x).toBeGreaterThan(0);
});

async function contrast(text: Locator) {
  return text.evaluate((element) => {
    const rgb = (value: string) => value.match(/[\d.]+/g)!.map(Number);
    const style = getComputedStyle(element);
    const ink = rgb(style.color);
    let parent = element.parentElement!;
    while (getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") parent = parent.parentElement!;
    const paper = rgb(getComputedStyle(parent).backgroundColor);
    const alpha = Number(style.opacity);
    const light = (channels: number[]) => channels.slice(0, 3).reduce((sum, value, index) => {
      const s = value / 255;
      return sum + [0.2126, 0.7152, 0.0722][index] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
    }, 0);
    const painted = ink.slice(0, 3).map((value, index) => value * alpha + paper[index] * (1 - alpha));
    return (light(painted) + 0.05) / (light(paper) + 0.05);
  });
}

test("ultimate points meet text contrast in Replay and a saved roster snapshot", async ({ page }) => {
  await page.goto(game);
  const points = (scope: Locator) => scope.locator('[data-ultimate][data-left="false"] > b').filter({ hasText: /^0\/6$/ }).first();
  const roster = page.getByRole("complementary", { name: "Round details" });
  await expect(points(roster)).toBeVisible();
  expect.soft(await contrast(points(roster))).toBeGreaterThanOrEqual(4.5);
  await page.getByRole("button", { name: "Snapshot: Cloud9 players", exact: true }).click();
  await page.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await tab(page, "Evaluation").click();
  const snapshot = evaluation(page).locator(".evaluation-snapshot-picture");
  await expect(points(snapshot)).toBeVisible();
  expect(await contrast(points(snapshot))).toBeGreaterThanOrEqual(4.5);
});

test("hosted snapshot confirmation and evaluation saving reflect work kept in this tab", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(game);
  await page.getByRole("button", { name: "Snapshot: Cloud9 players", exact: true }).click();
  await page.getByRole("button", { name: "Save to Evaluation" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Added to Evaluation" });
  await expect(toast).toBeInViewport({ ratio: 1 });
  await tab(page, "Evaluation").click();
  // Watched from before the typing: it is gone again a moment later, which a slow machine can miss.
  await evaluation(page).evaluate((element) => {
    new MutationObserver(() => {
      const shown = [...element.querySelectorAll("[role=status]")]
        .some((status) => status.textContent.includes("Saving...") && status.checkVisibility());
      if (shown) document.documentElement.dataset.sawSaving = "yes";
    }).observe(element, { subtree: true, childList: true, characterData: true });
  });
  await evaluation(page).getByRole("textbox", { name: "Title", exact: true }).fill("Review notes");
  await expect(page.locator("html")).toHaveAttribute("data-saw-saving", "yes");
  await page.reload();
  await tab(page, "Evaluation").click();
  await expect(evaluation(page).getByText("Nothing here yet")).toBeVisible();
});
