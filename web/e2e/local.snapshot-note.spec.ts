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

test("a phone shows why a snapshot was not saved, right above the buttons", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route(evaluation, (route) => route.request().method() === "PUT"
    ? route.fulfill({ status: 503, json: { detail: "Saving failed. Try again." } }) : route.fallback());
  const dialog = await openNote(page);
  await dialog.getByRole("textbox", { name: "Note" }).fill("Hold mid");
  const save = dialog.getByRole("button", { name: "Save to Evaluation" });
  await save.click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toHaveText("Not saved: Saving failed. Try again.");
  expect(await alert.evaluate((element) => {
    const { left, top, height } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(left + 40, top + height / 2));
  })).toBe(true);
  const [words, button] = await Promise.all([alert, save].map(async (element) => (await element.boundingBox())!));
  expect(words.y + words.height).toBeLessThanOrEqual(button.y);
  expect(button.y - words.y - words.height).toBeLessThanOrEqual(12);
});

for (const width of [390, 375, 360]) {
  test(`the snapshot's three buttons share one line on a phone ${width} px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const foot = (await openNote(page)).locator(".snapshot-note-foot");
    await expect(foot.getByRole("button")).toHaveText(["Cancel", "Let little homie write it", "Save to Evaluation"]);
    // The note slides in, so the buttons are measured together once it has stopped.
    const { tops, room } = await foot.evaluate(async (line) => {
      await document.fonts.ready;
      await Promise.all(line.closest("[role=dialog]")!.getAnimations().map(({ finished }) => finished));
      const buttons = [...line.querySelectorAll("button")].map((button) => button.getBoundingClientRect());
      return { tops: buttons.map(({ top }) => Math.round(top)), room: line.clientWidth - (buttons[2].right - buttons[0].left) };
    });
    expect(new Set(tops).size).toBe(1);
    // Letters are up to a fiftieth wider on other computers, so the line needs some room left.
    expect(room).toBeGreaterThanOrEqual(6);
  });
}
