import { expect, test, type Page } from "@playwright/test";

const game = "/library/games/showmatch.1.ascent";
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const rosterTeam = (page: Page, index: number) => page.locator(".review-roster-team[data-snapshot-part]").nth(index);

test.afterEach(async ({ page }) => page.unrouteAll({ behavior: "wait" }));

/** Little homie's answer to any question, invented. */
async function answer(page: Page, claims: object[]) {
  await page.route("**/games/*/ask", (route) => route.fulfill({ json: { status: "answered", left_out: false, claims, options: [] } }));
}

test("Enter takes the part outlined last, by the pointer or the keyboard", async ({ page }) => {
  await page.goto(game);
  await expect(rosterTeam(page, 1)).toBeVisible();
  await button(page, "Take a snapshot").click();
  await page.keyboard.press("Tab");
  const outline = page.locator(".snapshot-outline");
  const first = await outline.getAttribute("data-label");
  await rosterTeam(page, 1).hover({ position: { x: 60, y: 50 } });
  await expect(outline).not.toHaveAttribute("data-label", first!);
  const team = (await outline.getAttribute("data-label"))!.replace(/^Replay: (.*) players$/, "$1");
  await page.keyboard.press("Enter");
  await expect(page.locator(".snapshot-note")).toContainText(`Replay - ${team}, round 1`);
});

test("with nothing outlined, Enter takes nothing", async ({ page }) => {
  await page.goto(game);
  await expect(rosterTeam(page, 1)).toBeVisible();
  await button(page, "Take a snapshot").click();
  await page.getByRole("heading", { name: /^Round 1/ }).hover();
  await expect(page.locator(".snapshot-outline.is-on")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page.locator(".snapshot-hint")).toBeVisible();
  // Tab picks up where it was, and Enter takes what it outlines.
  await page.keyboard.press("Tab");
  await expect(page.locator(".snapshot-outline.is-on")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.locator(".snapshot-note")).toBeVisible();
});

test("the outline stays on its part when the window changes size", async ({ page }) => {
  await page.goto(game);
  await expect(rosterTeam(page, 0)).toBeVisible();
  await button(page, "Take a snapshot").click();
  await page.keyboard.press("Tab");
  await page.setViewportSize({ width: 768, height: 600 });
  await expect.poll(async () => {
    const [outline, part] = [await page.locator(".snapshot-outline").boundingBox(), await rosterTeam(page, 0).boundingBox()];
    return Math.max(Math.abs(outline!.x + 4 - part!.x), Math.abs(outline!.y + 4 - part!.y));
  }).toBeLessThan(2);
});

test("a round that is playing stops when an answer opens Economy", async ({ page }) => {
  await answer(page, [{
    text: "No matching buys in round 1.", rounds: [], tool: "economy", opens_in: "Economy", filters: {}, counted_over: "Cloud9",
    not_counted: [], count: 0, out_of: 1, marks: [], missing: {},
    ticks: [{ game_id: "showmatch.1.ascent", round_number: 1, found: false, seconds: null, missing: {} }],
    view: { kind: "economy_chart", moment: null },
  }]);
  await page.goto(`${game}?round=1&seconds=60`);
  await button(page, "Ask little homie").or(tab(page, "Ask little homie")).first().click();
  const field = page.locator(".ask-form input");
  await field.fill("How many full buys in round one?");
  await field.press("Enter");
  await expect(button(page, "Open in Economy")).toBeVisible();
  await button(page, "Play").click();
  await expect(button(page, "Pause")).toBeVisible();
  await button(page, "Open in Economy").click();
  await expect(page.locator(".economy-round-title")).toHaveText(/Round 1/);
  await tab(page, "Replay").click();
  await expect(button(page, "Play")).toBeVisible();
});

test("a highlighted player's small Heatmap is described as that player's", async ({ page }) => {
  await answer(page, []);
  await page.goto(game);
  await tab(page, "Heatmap").click();
  await page.locator(".heat-player").nth(1).click();
  const mini = page.locator(".heat-mini").nth(1);
  const name = await mini.locator(".heat-mini-name > span").last().innerText();
  await mini.scrollIntoViewIfNeeded();
  await page.locator(".ask-pencil").click();
  await mini.click({ position: { x: 30, y: 30 } });
  await page.locator(".ask-composer input").fill("Where did this player go?");
  await page.locator(".ask-composer input").press("Enter");
  await expect(page.locator(".ask-highlight-words")).toContainText(`Heatmap: where ${name} was`);
});

test("pressing what is already chosen keeps the choices under it", async ({ page }) => {
  await page.goto(game);
  await tab(page, "Utility").click();
  const faces = page.locator(".utility-face");
  const abilities = page.locator(".utility-ability");
  await faces.nth(1).click();
  await abilities.nth(1).click();
  await expect(abilities.nth(1)).toHaveAttribute("aria-pressed", "true");
  await faces.nth(1).click();
  await page.locator(".utility-teams [aria-pressed=true]").click();
  await expect(faces.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(abilities.nth(1)).toHaveAttribute("aria-pressed", "true");

  await tab(page, "Heatmap").click();
  const player = page.locator(".heat-player").nth(2);
  await player.click();
  await page.locator(".heat-team[aria-pressed=true]").click();
  await expect(player).toHaveAttribute("aria-pressed", "true");
});

test("a round missing from the record leaves the number of rounds unsaid", async ({ page }) => {
  await page.route("**/api/games/showmatch.1.ascent", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.rounds = json.rounds.filter(({ number }: { number: number }) => number !== 2);
    json.missing.rounds = "Round 2 was not recorded.";
    await route.fulfill({ response, json });
  });
  await page.goto(`${game}?round=22`);
  await expect(page.getByRole("heading", { name: "Round 22", exact: true })).toBeVisible();
  await expect(button(page, "Round 22, pick a round")).toHaveText("Round 22");
});

test.describe("by touch", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, reducedMotion: "reduce" });

  test("a square's details close when the heat goes back to all rounds", async ({ page }) => {
    await page.goto(game);
    await tab(page, "Heatmap").tap();
    await button(page, "Deaths").tap();
    await expect(page.locator(".heat-target").first().or(page.getByText("Heat needs the map picture"))).toBeAttached();
    test.skip(await page.locator(".heat-target").count() === 0, "The map's picture is not installed, so there is no heat");
    await button(page, "Pick rounds").tap();
    for (let number = 13; number <= 18; number += 1) {
      await page.getByRole("checkbox", { name: new RegExp(`^Round ${number},`) }).tap();
    }
    await page.keyboard.press("Escape");
    await expect(page.locator(".heat-key").filter({ hasText: "6 picked rounds" })).toBeVisible();
    const tip = page.locator(".heat-tip");
    for (const square of await page.locator(".heat-target").all()) {
      const box = (await square.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      if (await tip.isVisible()) break;
    }
    await expect(tip).toBeVisible();
    await button(page, "All rounds").tap();
    await expect(page.locator(".heat-key").filter({ hasText: "picked rounds" })).toHaveCount(0);
    await expect(tip).toHaveCount(0);
  });
});
