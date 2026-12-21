import { expect, test } from "@playwright/test";
import { signIn } from "./support/session";

test("an over-limit snapshot title leaves note saves intact", async ({ page }) => {
  await signIn(page);
  await page.goto("/library/games/practice.1.ascent");
  await page.getByRole("button", { name: /^Snapshot: .* players$/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Note" }).fill("Initial note");
  await dialog.getByRole("button", { name: "Save to Evaluations" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Evaluations", exact: true }).click();
  const edit = dialog.getByRole("button", { name: /^Edit title of / });
  const original = await edit.getAttribute("aria-label");
  await edit.click();
  const title = dialog.getByRole("textbox", { name: /^Title of / });
  await title.fill("A".repeat(20_001));
  await title.press("Enter");
  await expect(title).toBeFocused();
  await title.press("Tab");
  await expect(title).not.toBeFocused();
  await expect(title).toHaveAttribute("aria-invalid", "true");
  const saved = page.waitForResponse(response =>
    response.request().method() === "PUT" && response.url().endsWith("/evaluation"));
  await dialog.getByRole("textbox", { name: "Note" }).fill("Edited note");
  expect((await saved).ok()).toBe(true);
  await title.press("Escape");
  await page.reload();
  await page.getByRole("button", { name: "Evaluations", exact: true }).click();
  await expect(edit).toHaveAttribute("aria-label", original!);
  await expect(dialog.getByRole("textbox", { name: "Note" })).toHaveValue("Edited note");
});
