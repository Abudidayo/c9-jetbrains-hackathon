import { expect, test, type Page } from "@playwright/test";
import { drawingTools, roundLoaded } from "./support/roundPlayer";

/** The test page with every state little homie can be in (docs/research/assistant-harness.md, section 10). */
const states = ["idle", "sleeping", "hover", "held", "landing", "listening", "thinking", "talking", "drawing", "writing",
  "walking", "done", "unsure"];

async function openStates(page: Page) {
  await page.goto("/little-homie.html");
  for (const state of states) {
    const homie = page.locator(`.little-homie[data-state="${state}"]`).first();
    await expect(homie).toBeVisible();
    expect(await homie.locator("path").count()).toBeGreaterThan(3);
  }
}
const drawn = (page: Page) => page.locator(".little-homie").evaluateAll((all) => all.map((homie) => homie.innerHTML));

test("every state can be seen, and those that repeat keep moving", async ({ page }) => {
  await openStates(page);
  const before = await drawn(page);
  // Landing and done play once and may be over.
  await expect.poll(async () => {
    const now = await drawn(page);
    now.forEach((picture, index) => { if (picture !== before[index]) before[index] = "moved"; });
    return before.filter((picture) => picture !== "moved").length;
  }).toBeLessThanOrEqual(2);
});

test("every state stands still with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStates(page);
  const before = await drawn(page);
  await page.waitForTimeout(2_000);
  expect(await drawn(page)).toEqual(before);
});

/** Little homie in the game review: where it can rest, and what it does while the coach works. */
async function openReview(page: Page) {
  await page.goto("/library/games/practice.1.ascent");
  await roundLoaded(page);
}
const homie = (page: Page) => page.getByRole("button", { name: "Ask little homie" });

async function dropOn(page: Page, x: number, y: number) {
  const box = (await homie(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 6 });
  await expect(page.locator(".ask-opener .little-homie")).toHaveAttribute("data-state", "held");
  // Its tools step away while it is carried.
  await expect(page.getByRole("button", { name: "Take a snapshot" })).toHaveCSS("opacity", "0");
  await page.mouse.up();
}
/** The map's controls that the dock, its two tools or a bubble over its head would cover. */
const covered = (page: Page) => page.evaluate(() => {
  const dock = document.querySelector(".ask-dock")!.getBoundingClientRect();
  const controls = [...document.querySelectorAll(".review-map :is(button, a, input, select)")]
    .filter((control) => !control.closest("svg, .ask-dock"));
  return {
    controls: controls.length,
    covered: controls.filter((control) => {
      const box = control.getBoundingClientRect();
      return box.left < dock.right && box.right > dock.left && box.top < dock.bottom && box.bottom > dock.top - 28;
    }).map((control) => control.getAttribute("aria-label") ?? control.textContent),
  };
});

for (const width of [390, 1024, 1440]) {
  test(`little homie never rests on the map's controls at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openReview(page);
    for (const tab of ["Replay", "Utility", "Stats", "Heatmap"]) {
      await page.getByRole("tab", { name: tab }).click();
      const tools = drawingTools(page);
      await expect(tools).toBeVisible();
      await tools.scrollIntoViewIfNeeded();
      const button = (await tools.getByRole("button").first().boundingBox())!;
      for (const [dx, dy] of [[0, 0], [17, 17], [34, 34], [-60, -40], [110, 20], [20, 60]] as const) {
        await dropOn(page, button.x + dx, button.y + dy);
        const now = await covered(page);
        expect(now.controls, tab).toBeGreaterThan(0);
        expect(now.covered, `${tab}, dropped at ${dx}, ${dy} from the drawing tools`).toEqual([]);
      }
      // The settings pop-up opens over little homie: here it stands over the map where the pop-up will be.
      const gear = page.getByRole("button", { name: "Settings", exact: true });
      const gearBox = (await gear.boundingBox())!;
      await dropOn(page, gearBox.x - 120, gearBox.y - 160);
      await gear.click();
      const menu = page.locator(".settings-pop");
      await expect(menu).toBeVisible();
      const reached = await menu.locator("button, input").evaluateAll((all) => all.every((control) => {
        const box = control.getBoundingClientRect();
        if (box.bottom > innerHeight || control.closest("details:not([open])")) return true;
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return Boolean(top?.closest(".settings-pop"));
      }));
      expect(reached, tab).toBe(true);
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
    }
    // Under the button on a tall map, little homie would be over it on a short one.
    if (width === 1440) {
      await page.getByRole("tab", { name: "Replay" }).click();
      const button = (await drawingTools(page).getByRole("button").first().boundingBox())!;
      await dropOn(page, button.x + 20, button.y + 60);
      await page.setViewportSize({ width: 390, height: 900 });
      await expect.poll(async () => (await covered(page)).covered).toEqual([]);
    }
  });
}

test("little homie stays where it is let go beside a control", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReview(page);
  const button = (await drawingTools(page).boundingBox())!;
  await page.evaluate(() => {
    const counted = window as unknown as { moves: number };
    counted.moves = 0;
    new MutationObserver((changes) => { counted.moves += changes.length; })
      .observe(document.querySelector(".ask-dock")!, { attributes: true, attributeFilter: ["style"] });
  });
  const moves = () => page.evaluate(() => (window as unknown as { moves: number }).moves);
  // Close enough below it and to its right that little homie is moved off it. The browser rounds each place differently.
  for (const [dx, dy] of [[114, 84], [122, 90], [135, 93], [146, 29], [148, 40], [143, 51]] as const) {
    const from = (await homie(page).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(button.x + dx, button.y + dy, { steps: 6 });
    const [before, held] = [await moves(), await homie(page).boundingBox()];
    await page.mouse.up();
    await expect(page.locator(".ask-opener .little-homie")).not.toHaveAttribute("data-state", "held");
    expect(await homie(page).boundingBox(), `let go at ${dx}, ${dy}`).toEqual(held);
    expect(await moves() - before, `let go at ${dx}, ${dy}`).toBe(0);
  }
});

test("little homie shows what is going on in the review", async ({ page }) => {
  await page.clock.install();
  await openReview(page);
  const state = page.locator(".ask-opener .little-homie");
  await expect(state).toHaveAttribute("data-state", "idle");
  await page.clock.runFor(26_000);
  await expect(state).toHaveAttribute("data-state", "sleeping");
  await homie(page).hover();
  await expect(state).toHaveAttribute("data-state", "hover");
  await expect(page.getByRole("button", { name: "Take a snapshot" })).toHaveCSS("opacity", "1");

  await page.getByRole("button", { name: "Highlight something to ask about" }).click();
  await expect(state).toHaveAttribute("data-state", "listening");
  await page.keyboard.press("Escape");
  await expect(state).not.toHaveAttribute("data-state", "listening");

  await homie(page).click();
  await expect(page.getByRole("heading", { name: "Suggested" })).toBeVisible();
  const field = page.getByRole("textbox", { name: "Ask a question" });
  await field.fill("   ");
  await expect(state).not.toHaveAttribute("data-state", "listening");
  await field.fill("Where do they hold?");
  await expect(state).toHaveAttribute("data-state", "listening");
  // It stops when Ask closes on a question not sent, and goes on when Ask opens again.
  await homie(page).click();
  await expect(state).not.toHaveAttribute("data-state", "listening");
  await homie(page).click();
  await expect(state).toHaveAttribute("data-state", "listening");
  await field.press("Enter");
  await expect(state).not.toHaveAttribute("data-state", "listening");
  await expect(page.getByRole("log", { name: "Questions and answers" })).toContainText("Where do they hold?");
  await expect(page.getByRole("heading", { name: "Ask next" })).toBeVisible();
});
