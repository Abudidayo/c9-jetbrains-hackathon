import { expect, test } from "@playwright/test";
import { signIn } from "./support/session";

test("a snapshot needs an explicit unlock when another tab locks the evaluation", async ({ page, context }) => {
  // This invented game has its own evaluation, separate from the practice and showmatch tests.
  const game = "ex2-paper-1.1.ascent";
  const review = `/library/games/${game}`;
  const evaluationPath = `/api/work/games/${game}/evaluation`;

  await signIn(page);
  await page.goto(review);
  await page.getByRole("tab", { name: "Evaluation" }).click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("First push");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Replay" }).click();
  await page.getByRole("button", { name: /^Snapshot: .* players$/ }).first().click();
  const dialog = page.getByRole("dialog");
  const note = dialog.getByRole("textbox", { name: "Note" });
  await note.fill("Watch the first push.");
  const save = dialog.getByRole("button", { name: "Save to Evaluation" });
  await expect(save).toBeEnabled();

  const other = await context.newPage();
  await other.goto(review);
  await other.getByRole("tab", { name: "Evaluation" }).click();
  await other.getByRole("button", { name: "Lock in", exact: true }).click();
  await expect(other.getByText("Saved", { exact: true })).toBeVisible();

  await save.click();
  await expect(dialog.getByRole("alert")).toHaveText("Not saved. The evaluation was locked in.");
  await expect(note).toHaveValue("Watch the first push.");
  const locked = await (await page.request.get(evaluationPath)).json();
  expect(locked).toMatchObject({ status: "Done", content: { title: "First push", blocks: [] } });

  const unlock = dialog.getByRole("button", { name: "Unlock and save" });
  await unlock.click();
  await expect(dialog).toBeHidden();
  const saved = await (await page.request.get(evaluationPath)).json();
  expect(saved.status).toBe("In progress");
  expect(saved.content.blocks).toHaveLength(1);
  expect(saved.content.blocks[0]).toMatchObject({ kind: "snapshot", note: "Watch the first push." });
});
