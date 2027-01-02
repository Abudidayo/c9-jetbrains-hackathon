import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./support/session";

const game = "/library/games/practice.1.ascent";
const evaluation = "**/api/work/games/*/evaluation";

async function openNote(page: Page) {
  await page.getByRole("button", { name: /^Snapshot: .* players$/ }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Save to Evaluation" })).toBeEnabled();
  return dialog;
}

test.beforeEach(async ({ page }) => {
  await page.route(evaluation, (route) => route.fulfill({ status: 404, json: { detail: "No saved work here yet." } }));
  await signIn(page);
  await page.goto(game);
});

test("a snapshot note is read-only while saving and ready to edit if the save fails", async ({ page }) => {
  let failSave!: () => void;
  const pending = new Promise<void>((resolve) => { failSave = resolve; });
  await page.route(evaluation, async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await pending;
    await route.abort("connectionrefused");
  });

  const dialog = await openNote(page);
  const note = dialog.getByRole("textbox", { name: "Note" });
  await note.fill("Watch the first push.");
  await dialog.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(dialog.getByRole("button", { name: "Saving..." })).toBeVisible();

  try {
    await note.press("End");
    await note.press("x");
    await expect(note).toHaveValue("Watch the first push.");
    await expect(note).not.toBeEditable();
  } finally {
    failSave();
  }

  await expect(dialog.getByRole("alert")).toHaveText(/^Not saved/);
  await expect(note).toBeFocused();
  await expect(note).toBeEditable();
  await expect(note).toHaveValue("Watch the first push.");
});

test("only a snapshot note with text warns before a reload", async ({ page }) => {
  const dialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.type());
    await dialog.dismiss();
  });

  await openNote(page);
  await page.reload();
  expect(dialogs).toEqual([]);

  const dialog = await openNote(page);
  const note = dialog.getByRole("textbox", { name: "Note" });
  await note.fill("Watch the first push.");
  const outcome = Promise.race([page.waitForEvent("dialog"), page.waitForEvent("domcontentloaded")]);
  await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
  await outcome;
  expect(dialogs).toEqual(["beforeunload"]);
  await expect(note).toHaveValue("Watch the first push.");

  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.reload();
  expect(dialogs).toEqual(["beforeunload"]);
});
