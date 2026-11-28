import { readFileSync } from "node:fs";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Download, type Page } from "@playwright/test";
import { FAKE_MAP_RGB, MAP_IMAGE_HOST, fakeMapImages, watchExternalHosts } from "./fakeMapImage";

const SAMPLE_PATH = fileURLToPath(new URL("../../fixtures/synthetic/board-doc.sample.json", import.meta.url));
const sample = JSON.parse(readFileSync(SAMPLE_PATH, "utf8")) as Record<string, unknown> & {
  name: string;
  items: unknown[];
};
const SAMPLE_NAME = sample.name;

const BIND_ID = "2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba";

/** Set SCREENSHOT_DIR to keep screenshots of the dialogs for a visual review; otherwise they are skipped. */
const SHOT_DIR = process.env.SCREENSHOT_DIR;
async function shot(page: Page, name: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOT_DIR, `${name}.png`) });
}

const stage = (page: Page) => page.getByTestId("board-stage");
const boardName = (page: Page) => page.getByTestId("board-name");
const saveStatus = (page: Page) => page.getByTestId("save-status");
const menuButton = (page: Page) => page.getByRole("button", { name: "Board", exact: true });

async function openApp(page: Page) {
  await fakeMapImages(page);
  await page.goto("/");
  await expect(stage(page)).toBeVisible();
  await expect(page.getByTestId("match-map")).toHaveText("Ascent");
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
}

async function chooseMenuItem(page: Page, name: string | RegExp) {
  await menuButton(page).click();
  await page.getByRole("menuitem", { name }).click();
}

interface Upload {
  name: string;
  mimeType: string;
  buffer: Buffer;
}
const asFile = (doc: unknown, name = "board.motifboard.json"): Upload => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(doc)),
});

/** Imports through the dialog; resolves once the dialog is gone (success). */
async function importBoard(page: Page, file: string | Upload) {
  await chooseMenuItem(page, /Import file/);
  await expect(page.getByRole("dialog", { name: "Import a board" })).toBeVisible();
  await page.getByTestId("import-input").setInputFiles(file);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function waitSaved(page: Page) {
  await expect(saveStatus(page)).toHaveAttribute("data-status", "saved");
}

async function readDownload(download: Download): Promise<Buffer> {
  const path = await download.path();
  return readFileSync(path);
}

test.describe("save, load and export", () => {
  test("an imported board is saved and reopens after a reload", async ({ page, baseURL }) => {
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    const externalHosts = watchExternalHosts(page, baseURL);
    await openApp(page);

    await expect(boardName(page)).toHaveText("Untitled board");
    await importBoard(page, SAMPLE_PATH);
    await expect(boardName(page)).toHaveText(SAMPLE_NAME);
    await waitSaved(page);
    await expect(saveStatus(page)).toContainText("Saved");
    await shot(page, "01-menu-after-import");

    await page.reload();
    await expect(stage(page)).toBeVisible();
    await expect(boardName(page)).toHaveText(SAMPLE_NAME);

    await chooseMenuItem(page, /Open board/);
    const rows = page.getByTestId("board-row");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(SAMPLE_NAME);
    await expect(rows.first()).toContainText(`${sample.items.length} items`);
    await expect(rows.first()).toContainText("Open now");
    await page.keyboard.press("Escape");

    expect(new Set(externalHosts)).toEqual(new Set([MAP_IMAGE_HOST]));
    expect(consoleErrors).toEqual([]);
  });

  test("an untouched empty board is not saved", async ({ page }) => {
    await openApp(page);
    await page.waitForTimeout(800);
    await page.reload();
    await expect(stage(page)).toBeVisible();
    await chooseMenuItem(page, /Open board/);
    await expect(page.getByRole("dialog", { name: "Open a board" })).toContainText("No saved boards yet");
    await shot(page, "02-open-empty");
  });

  test("the stage follows the map of an opened board", async ({ page }) => {
    await openApp(page);
    await importBoard(
      page,
      asFile({ ...sample, id: "on-bind", name: "On Bind", map: { id: BIND_ID, name: "Bind" } }),
    );
    await expect(stage(page)).toHaveAttribute("data-map", "Bind");
    await importBoard(page, SAMPLE_PATH);
    await expect(stage(page)).toHaveAttribute("data-map", "Ascent");

    await chooseMenuItem(page, /Open board/);
    await page.getByRole("button", { name: /^On Bind/ }).click();
    await expect(stage(page)).toHaveAttribute("data-map", "Bind");
    await expect(boardName(page)).toHaveText("On Bind");
  });

  test("rename: Enter keeps it across a reload, Escape cancels", async ({ page }) => {
    await openApp(page);
    await importBoard(page, SAMPLE_PATH);

    await boardName(page).click();
    const input = page.getByRole("textbox", { name: "Board name" });
    await input.fill("Thrown away");
    await input.press("Escape");
    await expect(boardName(page)).toHaveText(SAMPLE_NAME);

    await boardName(page).click();
    await input.fill("B site retake");
    await input.press("Enter");
    await expect(boardName(page)).toHaveText("B site retake");
    await expect(saveStatus(page)).toHaveAttribute("data-status", /saving|saved/);
    await waitSaved(page);

    await page.reload();
    await expect(boardName(page)).toHaveText("B site retake");
  });

  test("a long name is cut short on screen and the full name is the tooltip", async ({ page }) => {
    await openApp(page);
    const long = "A very long board name that goes on and on ".repeat(4).trim();
    await importBoard(page, asFile({ ...sample, id: "long", name: long }));
    await expect(boardName(page)).toHaveAttribute("title", long);
    const box = await boardName(page).boundingBox();
    expect(box!.width).toBeLessThanOrEqual(210);
  });

  test("the top bar does not shift when the save status changes", async ({ page }) => {
    await openApp(page);
    await importBoard(page, SAMPLE_PATH);
    await waitSaved(page);
    const measure = () =>
      page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const status = rect("[data-testid=save-status]");
        const button = rect("[data-testid=board-menu-button]");
        return { statusWidth: status.width, buttonLeft: button.left };
      });
    const before = await measure();
    await boardName(page).click();
    await page.getByRole("textbox", { name: "Board name" }).fill("Changed");
    await page.keyboard.press("Enter");
    await expect(saveStatus(page)).toHaveAttribute("data-status", "saving");
    const during = await measure();
    await waitSaved(page);
    const after = await measure();
    expect(during).toEqual(before);
    expect(after).toEqual(before);
  });

  test("duplicate opens a saved copy", async ({ page }) => {
    await openApp(page);
    await importBoard(page, SAMPLE_PATH);
    await chooseMenuItem(page, "Duplicate");
    await expect(boardName(page)).toHaveText(`${SAMPLE_NAME} copy`);
    await waitSaved(page);

    await page.reload();
    await expect(boardName(page)).toHaveText(`${SAMPLE_NAME} copy`);
    await chooseMenuItem(page, /Open board/);
    const rows = page.getByTestId("board-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: `${SAMPLE_NAME} copy` })).toContainText(
      `${sample.items.length} items`,
    );
  });

  test("importing the same file twice keeps both boards", async ({ page }) => {
    await openApp(page);
    await importBoard(page, SAMPLE_PATH);
    await importBoard(page, SAMPLE_PATH);
    await expect(page.getByTestId("board-notice")).toContainText("added as a separate board");
    await chooseMenuItem(page, /Open board/);
    await expect(page.getByTestId("board-row")).toHaveCount(2);
  });

  test("delete asks first, names the board, and removes it", async ({ page }) => {
    await openApp(page);
    await importBoard(page, SAMPLE_PATH);
    await importBoard(page, asFile({ ...sample, id: "second", name: "Second board" }));
    await waitSaved(page);

    await chooseMenuItem(page, /Delete board/);
    const dialog = page.getByRole("alertdialog", { name: 'Delete "Second board"?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await shot(page, "05-delete-confirm");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();
    await expect(boardName(page)).toHaveText("Second board");

    await chooseMenuItem(page, /Delete board/);
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete board" }).click();
    await expect(boardName(page)).toHaveText("Untitled board");
    await expect(page.getByTestId("board-notice")).toContainText('Deleted "Second board".');

    await chooseMenuItem(page, /Open board/);
    const rows = page.getByTestId("board-row");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(SAMPLE_NAME);

    await page.reload();
    await expect(boardName(page)).toHaveText("Untitled board");
  });

  test("the open list shows name, map, item count and time, most recent first", async ({ page }) => {
    await openApp(page);
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    await importBoard(
      page,
      asFile({ ...sample, id: "b1", name: "Oldest, on Ascent", updated_at: minutesAgo(3 * 24 * 60) }),
    );
    await importBoard(
      page,
      asFile({
        ...sample,
        id: "b2",
        name: "Middle, on Bind",
        map: { id: BIND_ID, name: "Bind" },
        items: [],
        updated_at: minutesAgo(150),
      }),
    );
    await importBoard(page, asFile({ ...sample, id: "b3", name: "Newest", updated_at: minutesAgo(2) }));
    await chooseMenuItem(page, /Open board/);
    const rows = page.getByTestId("board-row");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("Newest");
    await expect(rows.nth(0)).toContainText("Edited 2 minutes ago");
    await expect(rows.nth(1)).toContainText("Middle, on Bind");
    await expect(rows.nth(1)).toContainText("Bind");
    await expect(rows.nth(1)).toContainText("0 items");
    await expect(rows.nth(1)).toContainText("Edited 2 hours ago");
    await expect(rows.nth(2)).toContainText("Oldest, on Ascent");
    await expect(rows.nth(2)).toContainText("Edited 3 days ago");
    await shot(page, "03-open-several");
    await rows
      .nth(1)
      .getByRole("button", { name: /^Middle/ })
      .click();
    await expect(boardName(page)).toHaveText("Middle, on Bind");
  });

  test("a bad file shows readable errors and changes nothing", async ({ page }) => {
    await openApp(page);
    await importBoard(page, SAMPLE_PATH);
    await chooseMenuItem(page, /Import file/);
    const dialog = page.getByRole("dialog", { name: "Import a board" });

    await page
      .getByTestId("import-input")
      .setInputFiles(asFile({ ...sample, orientation: "sideways", rounds: [] }));
    const error = dialog.getByTestId("import-error");
    await expect(error).toContainText("This file is not a valid board.");
    await expect(error).toContainText("orientation");
    await expect(error).toContainText('unknown field "rounds"');
    await expect(error).toContainText("Nothing was changed.");
    await shot(page, "04-import-error");

    await page
      .getByTestId("import-input")
      .setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("nope") });
    await expect(error).toContainText("This file is not valid JSON.");

    await page
      .getByTestId("import-input")
      .setInputFiles({ name: "x.png", mimeType: "image/png", buffer: Buffer.from("png") });
    await expect(error).toContainText("is not a .json file");

    await page.getByTestId("import-input").setInputFiles({
      name: "huge.json",
      mimeType: "application/json",
      buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 32),
    });
    await expect(error).toContainText("is 5.1 MB, over the 5.0 MB limit");

    await page.keyboard.press("Escape");
    await expect(boardName(page)).toHaveText(SAMPLE_NAME);
    await chooseMenuItem(page, /Open board/);
    await expect(page.getByTestId("board-row")).toHaveCount(1);
  });

  test("a file can be dropped on the import zone", async ({ page }) => {
    await openApp(page);
    await chooseMenuItem(page, /Import file/);
    const data = await page.evaluateHandle(
      (content) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([content], "dropped.motifboard.json", { type: "application/json" }));
        return transfer;
      },
      JSON.stringify({ ...sample, id: "dropped", name: "Dropped in" }),
    );
    await page.getByTestId("import-zone").dispatchEvent("drop", { dataTransfer: data });
    await expect(boardName(page)).toHaveText("Dropped in");
  });

  test("export file downloads exactly the board", async ({ page }) => {
    await openApp(page);
    await importBoard(page, SAMPLE_PATH);
    const downloading = page.waitForEvent("download");
    await chooseMenuItem(page, "Export file");
    const download = await downloading;
    expect(download.suggestedFilename()).toBe("Sample- A execute notes.motifboard.json");
    const text = (await readDownload(download)).toString("utf8");
    expect(JSON.parse(text)).toEqual(sample);
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual(Object.keys(sample).sort());

    // Exported, deleted, imported again: the same board.
    await chooseMenuItem(page, /Delete board/);
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete board" }).click();
    await importBoard(page, {
      name: download.suggestedFilename(),
      mimeType: "application/json",
      buffer: Buffer.from(text),
    });
    await chooseMenuItem(page, "Export file");
  });

  test("export image downloads a PNG of the view with a footer band", async ({ page }) => {
    await openApp(page);
    await importBoard(page, SAMPLE_PATH);
    const box = (await stage(page).boundingBox())!;

    const downloading = page.waitForEvent("download");
    await chooseMenuItem(page, "Export image");
    const download = await downloading;
    expect(download.suggestedFilename()).toBe("Sample- A execute notes-Ascent.png");
    const bytes = await readDownload(download);
    expect(bytes.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(bytes.length).toBeGreaterThan(5_000);

    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    expect(width).toBe(Math.round(box.width * 2));
    expect(height).toBeGreaterThan(Math.round(box.height * 2) + 40);
    expect(height).toBeLessThan(Math.round(box.height * 2) + 300);

    // Look inside the picture: the map colour over a good part of the board, drawn text in the footer band.
    const inspected = await page.evaluate(
      async ({ base64, boardHeight, mapRgb }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        // Count map-coloured pixels rather than read one: a label or a drawing may sit on any single point.
        const board = context.getImageData(0, 0, image.width, boardHeight).data;
        let mapPixels = 0;
        for (let i = 0; i < board.length; i += 4) {
          if (board[i] === mapRgb[0] && board[i + 1] === mapRgb[1] && board[i + 2] === mapRgb[2]) mapPixels++;
        }
        const band = context.getImageData(
          0,
          boardHeight + 4,
          image.width,
          image.height - boardHeight - 4,
        ).data;
        const first = [band[0]!, band[1]!, band[2]!];
        let different = 0;
        for (let i = 0; i < band.length; i += 4) {
          if (band[i] !== first[0] || band[i + 1] !== first[1] || band[i + 2] !== first[2]) different++;
        }
        return { mapShare: mapPixels / (image.width * boardHeight), different };
      },
      {
        base64: bytes.toString("base64"),
        boardHeight: Math.round(box.height * 2),
        mapRgb: [...FAKE_MAP_RGB],
      },
    );
    expect(inspected.mapShare).toBeGreaterThan(0.15);
    expect(inspected.different).toBeGreaterThan(500);

    if (SHOT_DIR) {
      mkdirSync(SHOT_DIR, { recursive: true });
      const { writeFileSync } = await import("node:fs");
      writeFileSync(join(SHOT_DIR, "06-export.png"), bytes);
    }
  });

  test("the menu works with the keyboard and focus returns to its button", async ({ page }) => {
    await openApp(page);
    await menuButton(page).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "New board" })).toBeFocused();
    await shot(page, "00-menu");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter"); // Open board...
    const dialog = page.getByRole("dialog", { name: "Open a board" });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("button", { name: "Close" })).toBeFocused(); // focus stays inside
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();
  });

  test("when the browser blocks storage the app says so and keeps working", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("The operation is insecure.", "SecurityError");
        },
      });
    });
    const consoleErrors: string[] = [];
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    await openApp(page);
    await expect(saveStatus(page)).toHaveAttribute("data-status", "not-saved");
    await expect(saveStatus(page)).toContainText("Not saved in this browser");
    await shot(page, "07-not-saved");

    await importBoard(page, SAMPLE_PATH);
    await expect(boardName(page)).toHaveText(SAMPLE_NAME);
    await boardName(page).click();
    await page.getByRole("textbox", { name: "Board name" }).fill("Still editable");
    await page.keyboard.press("Enter");
    await expect(boardName(page)).toHaveText("Still editable");
    await expect(saveStatus(page)).toHaveAttribute("data-status", "not-saved");
    await chooseMenuItem(page, "Duplicate");
    await expect(boardName(page)).toHaveText("Still editable copy");
    await chooseMenuItem(page, /Open board/);
    await expect(page.getByTestId("board-row")).toHaveCount(2); // kept in memory for this visit
    expect(consoleErrors).toEqual([]);
  });
});
