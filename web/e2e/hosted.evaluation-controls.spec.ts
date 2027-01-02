import { expect, test } from "@playwright/test";

const game = "/library/games/practice.1.ascent";

test("double-clicking the lock control changes the status once and keeps focus", async ({ page }) => {
  await page.goto(game);
  await page.getByRole("tab", { name: "Evaluation" }).click();
  const evaluation = page.getByRole("region", { name: "Evaluation" });
  const lock = evaluation.getByRole("button", { name: "Lock in", exact: true });
  const edit = evaluation.getByRole("button", { name: "Edit", exact: true });
  const title = evaluation.getByRole("textbox", { name: "Title", exact: true });
  await title.fill("First push");

  await lock.dblclick();
  await expect(evaluation.getByText("Locked in", { exact: true })).toBeVisible();
  await expect(edit).toBeFocused();
  await expect(title).not.toBeEditable();

  // End the first click sequence before starting a new one.
  await evaluation.getByText("Locked in", { exact: true }).click();
  await edit.dblclick();
  await expect(evaluation.getByText("Drafting", { exact: true })).toBeVisible();
  await expect(lock).toBeFocused();
  await expect(title).toBeEditable();

  await evaluation.getByText("Drafting", { exact: true }).click();
  await lock.click();
  await expect(edit).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(lock).toBeFocused();
  await page.keyboard.press("Space");
  await expect(edit).toBeFocused();
});

test("the snapshot title shows a hand and its focus ring clears the clock", async ({ page }) => {
  await page.goto(game);
  await page.getByRole("button", { name: /^Snapshot: .* players$/ }).first().click();
  await page.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("tab", { name: "Evaluation" }).click();
  const title = page.getByRole("button", { name: /^Edit title of Replay/ });
  await title.click();
  const field = page.getByRole("textbox", { name: /^Title of Replay/ });
  await expect(field).toBeFocused();
  await field.press("Escape");
  await expect(title).toBeFocused();
  const edge = await title.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.getBoundingClientRect().bottom + parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
  });
  const clock = await page.locator(".evaluation-snapshot .snapshot-clock").boundingBox();
  expect(clock!.y).toBeGreaterThanOrEqual(edge);
  await expect(title).toHaveCSS("cursor", "pointer");
});
