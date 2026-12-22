import { expect, test, type Page } from "@playwright/test";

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
