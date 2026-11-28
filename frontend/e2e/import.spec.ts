import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { MAP_IMAGE_HOST, fakeMapImages, watchExternalHosts } from "./fakeMapImage";

// Each Playwright test runs in a fresh browser context, so every test starts with empty IndexedDB and localStorage;
// the first assertions of each flow check it ("No imported matches yet").

const MATCH_PATH = fileURLToPath(
  new URL("../../fixtures/synthetic/match-timeline.sample.json", import.meta.url),
);
const BOARD_PATH = fileURLToPath(new URL("../../fixtures/synthetic/board-doc.sample.json", import.meta.url));
const sample = JSON.parse(readFileSync(MATCH_PATH, "utf8")) as MatchDoc;

const BIND = { id: "2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba", name: "Bind" };

interface MatchDoc {
  synthetic: boolean;
  match: { id: string; map: { id: string | null; name: string } };
  teams: { id: string; name: string }[];
  [key: string]: unknown;
}

/** The sample as a match a person might import: another id and teams, `synthetic: false`, optionally on Bind. */
function imported(id: string, options: { teams?: [string, string]; bind?: boolean } = {}): MatchDoc {
  const doc = structuredClone(sample);
  doc.synthetic = false;
  doc.match.id = id;
  if (options.bind) doc.match.map = { ...BIND };
  const [a, b] = options.teams ?? ["Cloud9", "Sentinels"];
  doc.teams = [
    { id: doc.teams[0]!.id, name: a },
    { id: doc.teams[1]!.id, name: b },
  ];
  return doc;
}

const asUpload = (doc: unknown, name = "match.json") => ({
  name,
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify(doc)),
});

/** Set SCREENSHOT_DIR to keep screenshots of the dialog states for a visual review; otherwise they are skipped. */
const SHOT_DIR = process.env.SCREENSHOT_DIR;
async function shot(page: Page, name: string) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SHOT_DIR, `import-${name}.png`) });
}

const importButton = (page: Page) => page.getByTestId("import-match-button");
const dialog = (page: Page) => page.getByRole("dialog");
const stage = (page: Page) => page.getByTestId("board-stage");

async function openApp(page: Page) {
  await fakeMapImages(page);
  await page.goto("/");
  await expect(stage(page)).toBeVisible();
  await expect(page.getByTestId("match-map")).toHaveText("Ascent");
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
}

async function openImportDialog(page: Page) {
  await importButton(page).click();
  await expect(dialog(page)).toBeVisible();
}

/** Imports through the picker and waits for the success view. */
async function importFile(page: Page, doc: unknown, name = "match.json") {
  await page.getByTestId("import-input").setInputFiles(asUpload(doc, name));
}

async function importAndClose(page: Page, doc: unknown, name?: string) {
  await openImportDialog(page);
  await importFile(page, doc, name);
  await expect(page.getByTestId("import-success")).toBeVisible();
  await page.getByTestId("import-done").click();
  await expect(dialog(page)).toHaveCount(0);
}

/** A DataTransfer carrying one file, for dispatching drag events in the page. */
const fileTransfer = (page: Page, doc: unknown, name: string) =>
  page.evaluateHandle(
    ({ text, fileName }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([text], fileName, { type: "application/json" }));
      return transfer;
    },
    { text: JSON.stringify(doc), fileName: name },
  );

/** The board menu's own "Import file..." with the sample board: 5 items on Ascent, tied to the sample match. */
async function putBoardWithItemsOnAscent(page: Page) {
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await page.getByRole("menuitem", { name: /Import file/ }).click();
  await page.getByTestId("import-input").setInputFiles(BOARD_PATH);
  await expect(page.getByTestId("board-name")).toHaveText("Sample: A execute notes");
}

test.describe("importing a match", () => {
  test("a file chosen in the picker becomes the current match, at round 1", async ({ page, baseURL }) => {
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));
    const externalHosts = watchExternalHosts(page, baseURL);
    const nonGet: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET") nonGet.push(`${request.method()} ${request.url()}`);
    });
    await openApp(page);
    await expect(page.getByTestId("synthetic-badge")).toBeVisible();

    await openImportDialog(page);
    await expect(page.getByTestId("library-empty")).toBeVisible(); // clean storage
    await expect(dialog(page)).toContainText(
      "The file is read in your browser and stays on this device. Nothing is uploaded.",
    );
    await expect(page.getByTestId("accepted-type")).toHaveText([
      /\.json\s+MatchTimeline JSON/,
      /\.vrf\s+Replay file/,
    ]);
    await shot(page, "01-dialog-empty");

    await importFile(page, imported("c9-vs-sen"), "c9-vs-sen.json");
    const success = page.getByTestId("import-success");
    await expect(success).toContainText("Ascent: Cloud9 vs Sentinels");
    await expect(success).toContainText("3 rounds");
    await expect(success).toContainText("Stored in this browser only.");
    await shot(page, "02-success");
    await page.getByTestId("import-done").click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(importButton(page)).toBeFocused();

    await expect(page.getByTestId("match-map")).toHaveText("Ascent");
    await expect(page.getByTestId("match-teams")).toContainText("Cloud9");
    await expect(page.getByTestId("match-teams")).toContainText("Sentinels");
    await expect(page.getByTestId("match-rounds")).toHaveText("3 rounds");
    await expect(page.getByTestId("match-source")).toHaveText("Imported file");
    await expect(page.getByTestId("synthetic-badge")).toHaveCount(0);
    await expect(page.getByTestId("playback-round")).toContainText("Round 1 of 3");

    // Nothing left the machine: only the map image host was contacted, and nothing was sent anywhere.
    expect(new Set(externalHosts)).toEqual(new Set([MAP_IMAGE_HOST]));
    expect(nonGet).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("playback goes back to round 1 when another match is imported", async ({ page }) => {
    await openApp(page);
    await page.keyboard.press("]");
    await expect(page.getByTestId("playback-round")).toContainText("Round 2 of 3");
    await importAndClose(page, imported("fresh"));
    await expect(page.getByTestId("playback-round")).toContainText("Round 1 of 3");
  });

  test("a file dropped on the window is imported, with an overlay while it is dragged", async ({ page }) => {
    await openApp(page);
    const doc = imported("dropped", { teams: ["Drop A", "Drop B"] });
    const transfer = await fileTransfer(page, doc, "dropped.json");

    await page.dispatchEvent("body", "dragenter", { dataTransfer: transfer });
    const overlay = page.getByTestId("drop-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay).toContainText("Drop a match file to import it");
    await shot(page, "03-drop-overlay");

    await overlay.dispatchEvent("drop", { dataTransfer: transfer });
    await expect(overlay).toHaveCount(0);
    await expect(page.getByTestId("import-success")).toContainText("Drop A vs Drop B");
    await page.getByTestId("import-done").click();
    await expect(page.getByTestId("match-teams")).toContainText("Drop A");
  });

  test("a board file dropped on the boards menu's own import dialog goes there, not into the match importer", async ({
    page,
  }) => {
    await openApp(page);
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await page.getByRole("menuitem", { name: /Import file/ }).click();
    await expect(page.getByRole("dialog", { name: "Import a board" })).toBeVisible();
    const board = JSON.parse(readFileSync(BOARD_PATH, "utf8")) as unknown;
    const transfer = await fileTransfer(page, board, "board.motifboard.json");
    await page.dispatchEvent("body", "dragenter", { dataTransfer: transfer });
    await expect(page.getByTestId("drop-overlay")).toHaveCount(0);
    await page.getByTestId("import-zone").dispatchEvent("drop", { dataTransfer: transfer });
    await expect(page.getByTestId("board-name")).toHaveText("Sample: A execute notes");
    await expect(page.getByTestId("import-error")).toHaveCount(0);
    await expect(page.getByTestId("import-success")).toHaveCount(0);
  });

  test("the overlay ignores a drag that is not a file, such as a palette token", async ({ page }) => {
    await openApp(page);
    const transfer = await page.evaluateHandle(() => {
      const t = new DataTransfer();
      t.setData("text/plain", "token");
      return t;
    });
    await page.dispatchEvent("body", "dragenter", { dataTransfer: transfer });
    await expect(page.getByTestId("drop-overlay")).toHaveCount(0);
    await page.dispatchEvent("body", "dragleave", { dataTransfer: transfer });

    // A file drag appears and goes away when it leaves the window.
    const files = await fileTransfer(page, imported("x"), "x.json");
    await page.dispatchEvent("body", "dragenter", { dataTransfer: files });
    await expect(page.getByTestId("drop-overlay")).toBeVisible();
    await page.dispatchEvent("body", "dragleave", { dataTransfer: files });
    await expect(page.getByTestId("drop-overlay")).toHaveCount(0);
  });

  test("an invalid file shows what is wrong and leaves the current match untouched", async ({ page }) => {
    await openApp(page);
    const broken = imported("broken") as Record<string, unknown>;
    delete broken.teams;
    broken.surprise = 1;

    await openImportDialog(page);
    await importFile(page, broken, "broken.json");
    const error = page.getByTestId("import-error");
    await expect(error).toHaveAttribute("data-code", "invalid_format");
    await expect(error).toContainText("This is not a valid match file");
    await expect(error).toContainText('missing required field "teams"');
    await expect(error).toContainText('unknown field "surprise"');
    await expect(error).toContainText("Nothing was changed");
    await shot(page, "04-error-invalid");

    // Not JSON at all.
    await page.getByTestId("import-input").setInputFiles({
      name: "notes.json",
      mimeType: "application/json",
      buffer: Buffer.from("this is not json"),
    });
    await expect(error).toHaveAttribute("data-code", "not_json");
    await shot(page, "05-error-not-json");

    // Some other file type.
    await page.getByTestId("import-input").setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("hello"),
    });
    await expect(error).toHaveAttribute("data-code", "unsupported_file");

    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByTestId("synthetic-badge")).toBeVisible();
    await expect(page.getByTestId("match-teams")).toContainText("Team Alpha");
    await expect(page.getByTestId("playback-round")).toContainText("Round 1 of 3");
  });

  test("progress shows the stage and Cancel stops the import without changing anything", async ({ page }) => {
    await openApp(page);
    // Hold the read for a while so the progress view can be seen and cancelled.
    await page.evaluate(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const original = Blob.prototype.text;
      Blob.prototype.text = function (this: Blob) {
        return new Promise<string>((resolve) => setTimeout(() => resolve(original.call(this)), 1500));
      };
    });
    await openImportDialog(page);
    await importFile(page, imported("slow"), "slow.json");
    const progress = page.getByTestId("import-progress");
    await expect(progress).toContainText("slow.json");
    await expect(page.getByTestId("import-stage")).toHaveText("Reading the file...");
    await expect(page.getByRole("progressbar", { name: "Import progress" })).toBeVisible();
    await expect(dialog(page).getByRole("status")).toHaveText("Reading the file.");
    await expect(page.getByTestId("import-cancel")).toBeFocused();
    await shot(page, "11-progress");

    await page.getByTestId("import-cancel").click();
    await expect(page.getByTestId("import-zone")).toBeVisible();
    await page.waitForTimeout(1800); // the held read finishes; its result must be ignored
    await expect(page.getByTestId("library-empty")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("synthetic-badge")).toBeVisible();
  });

  test("a file over the 50 MB limit is refused before it is read", async ({ page }) => {
    await openApp(page);
    await openImportDialog(page);
    await page.getByTestId("import-input").setInputFiles({
      name: "huge.json",
      mimeType: "application/json",
      buffer: Buffer.alloc(52_000_000, 0x20),
    });
    const error = page.getByTestId("import-error");
    await expect(error).toHaveAttribute("data-code", "too_large");
    await expect(error).toContainText("This file is too large");
    await expect(error).toContainText("is 52 MB. The largest match file this build opens is 50 MB.");
    await shot(page, "12-error-too-large");
    await expect(page.getByTestId("synthetic-badge")).toBeVisible();
  });

  test("a .vrf file is recognised and says replays are not supported yet", async ({ page }) => {
    await openApp(page);
    await openImportDialog(page);
    await page.getByTestId("import-input").setInputFiles({
      name: "round.vrf",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("not a real replay"),
    });
    const error = page.getByTestId("import-error");
    await expect(error).toContainText("Replay files (.vrf) are not supported yet in this build.");
    await expect(page.getByTestId("synthetic-badge")).toBeVisible();
    await shot(page, "06-error-vrf");
  });

  test("an imported match is kept in the library, reopens after a reload and can be removed", async ({
    page,
  }) => {
    await openApp(page);
    await importAndClose(page, imported("kept", { teams: ["Cloud9", "Sentinels"] }), "kept.json");

    await page.reload();
    await expect(stage(page)).toBeVisible();
    await expect(page.getByTestId("match-teams")).toContainText("Cloud9");
    await expect(page.getByTestId("match-source")).toHaveText("Imported file");

    await openImportDialog(page);
    const row = page.getByTestId("library-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Ascent");
    await expect(row).toContainText("Cloud9 vs Sentinels");
    await expect(row).toContainText("3 rounds");
    await expect(row).toContainText("Imported file");
    await expect(row).toContainText("Imported just now");
    await expect(row).toContainText("Open now");
    await expect(page.getByTestId("stored-locally")).toHaveText("Stored in this browser only.");
    await shot(page, "07-library");

    // Remove asks first.
    await row.getByRole("button", { name: /^Remove/ }).click();
    await expect(row).toContainText("Remove this match from this browser?");
    await shot(page, "08-remove-confirm");
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: /^Remove/ }).click();
    await row.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByTestId("library-empty")).toBeVisible();
    await expect(page.getByTestId("library-notice")).toContainText("Removed Ascent: Cloud9 vs Sentinels");

    // The open match stays open for this visit; after a reload the app starts on the sample again.
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("match-teams")).toContainText("Cloud9");
    await page.reload();
    await expect(page.getByTestId("synthetic-badge")).toBeVisible();
  });

  test("a stored match opens from the library, and the sample is always available", async ({ page }) => {
    await openApp(page);
    await importAndClose(page, imported("first", { teams: ["First A", "First B"] }));
    await importAndClose(page, imported("second", { teams: ["Second A", "Second B"] }));
    await expect(page.getByTestId("match-teams")).toContainText("Second A");

    await openImportDialog(page);
    await expect(page.getByTestId("library-row")).toHaveCount(2);
    await expect(page.getByTestId("library-row").first()).toContainText("Second A"); // newest first
    await page.getByRole("button", { name: /^Open Ascent: First A/ }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByTestId("match-teams")).toContainText("First A");

    await openImportDialog(page);
    await page.getByTestId("load-sample").click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByTestId("synthetic-badge")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("synthetic-badge")).toBeVisible(); // the sample was the last open match
  });

  test("the sample file itself can be imported and keeps its synthetic badge", async ({ page }) => {
    await openApp(page);
    await importAndClose(page, sample, "sample.json");
    await expect(page.getByTestId("synthetic-badge")).toBeVisible();
    await expect(page.getByTestId("match-source")).toHaveCount(0);
  });
});

test.describe("a board with content", () => {
  test("a match on another map asks; a new board for it is the default", async ({ page }) => {
    await openApp(page);
    await putBoardWithItemsOnAscent(page);

    await openImportDialog(page);
    await importFile(page, imported("on-bind", { bind: true, teams: ["Bind A", "Bind B"] }), "bind.json");
    const question = dialog(page);
    await expect(question).toHaveAccessibleName("Use your board with this match?");
    await expect(question).toContainText("has 5 items placed on Ascent");
    await expect(question).toContainText("(Bind A vs Bind B) is on Bind");
    await expect(page.getByTestId("board-new")).toBeFocused();
    await expect(page.getByTestId("board-new")).toHaveText("Open a new board for this match");
    await expect(page.getByTestId("board-keep")).toHaveText("Keep this board");
    await expect(page.getByTestId("board-cancel")).toHaveText("Cancel import");
    await shot(page, "09-board-question");
    // Nothing has changed yet.
    await expect(page.getByTestId("match-teams")).toContainText("Team Alpha");

    await page.getByTestId("board-new").click();
    await expect(page.getByTestId("import-success")).toBeVisible();
    await page.getByTestId("import-done").click();
    await expect(page.getByTestId("match-teams")).toContainText("Bind A");
    await expect(stage(page)).toHaveAttribute("data-map", "Bind");
    await expect(page.getByTestId("board-name")).toHaveText("Untitled board");

    // The earlier board is still there.
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await page.getByRole("menuitem", { name: /Open board/ }).click();
    await expect(page.getByTestId("board-row")).toContainText("Sample: A execute notes");
  });

  test("'Keep this board' sets the match and leaves the board as it is", async ({ page }) => {
    await openApp(page);
    await putBoardWithItemsOnAscent(page);
    await openImportDialog(page);
    await importFile(page, imported("on-bind", { bind: true, teams: ["Bind A", "Bind B"] }));
    await page.getByTestId("board-keep").click();
    await page.getByTestId("import-done").click();
    await expect(page.getByTestId("match-teams")).toContainText("Bind A");
    await expect(page.getByTestId("board-name")).toHaveText("Sample: A execute notes");
    await expect(stage(page)).toHaveAttribute("data-map", "Ascent");
  });

  test("'Cancel import' changes nothing and stores nothing", async ({ page }) => {
    await openApp(page);
    await putBoardWithItemsOnAscent(page);
    await openImportDialog(page);
    await importFile(page, imported("on-bind", { bind: true, teams: ["Bind A", "Bind B"] }));
    await page.getByTestId("board-cancel").click();
    await expect(page.getByTestId("import-zone")).toBeVisible();
    await expect(page.getByTestId("library-empty")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("match-teams")).toContainText("Team Alpha");
    await expect(page.getByTestId("board-name")).toHaveText("Sample: A execute notes");
  });

  test("a board tied to another match asks even on the same map; the same match does not", async ({
    page,
  }) => {
    await openApp(page);
    await putBoardWithItemsOnAscent(page); // its match_ref is the sample match

    await openImportDialog(page);
    await importFile(page, sample, "sample.json"); // the match the board is for: no question
    await expect(page.getByTestId("import-success")).toBeVisible();
    await page.getByTestId("import-another").click();

    await importFile(page, imported("another-ascent"));
    await expect(page.getByTestId("board-question")).toBeVisible();
    await expect(dialog(page)).toContainText("placed for a different match");
    await shot(page, "10-board-question-match");
    await page.getByTestId("board-cancel").click();
  });

  test("an empty board just follows the match's map, with no question", async ({ page }) => {
    await openApp(page);
    await importAndClose(page, imported("on-bind", { bind: true }));
    await expect(stage(page)).toHaveAttribute("data-map", "Bind");
    await importAndClose(page, imported("back-on-ascent"));
    await expect(stage(page)).toHaveAttribute("data-map", "Ascent");
  });
});

test.describe("the dialog", () => {
  test("is a modal dialog: focus moves in and returns, Tab stays inside, Escape closes", async ({ page }) => {
    await openApp(page);
    await importButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeVisible();
    await expect(page.getByTestId("choose-file")).toBeFocused();
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press("Tab");
      expect(await dialog(page).evaluate((node) => node.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(importButton(page)).toBeFocused();
  });

  test("the top bar does not shift when a match is imported", async ({ page }) => {
    await openApp(page);
    const before = await importButton(page).boundingBox();
    const bar = await page.getByRole("banner").boundingBox();
    await importAndClose(page, imported("shift", { teams: ["Cloud9", "Sentinels"] }));
    const after = await importButton(page).boundingBox();
    expect(Math.abs((after?.y ?? 0) - (before?.y ?? 1))).toBeLessThan(1);
    expect(Math.abs((await page.getByRole("banner").boundingBox())!.height - bar!.height)).toBeLessThan(1);
    // Nothing in the bar overflows it.
    const overflow = await page.getByRole("banner").evaluate((node) => node.scrollWidth - node.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
