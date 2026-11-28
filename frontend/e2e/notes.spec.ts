import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { MAP_IMAGE_HOST, fakeMapImages, watchExternalHosts } from "./fakeMapImage";

// Notes pinned to a moment: write one with "Pin new items" on, scrub away and watch it go, jump back from the panel;
// pin an existing arrow; copy a moment to the board; reload and find the pins where they were.

/** Set to a folder to take screenshots with the real map art (needs network); unset in normal runs. */
const SHOTS = process.env.NOTES_SHOTS;
const stage = (page: Page) => page.getByTestId("board-stage");
const clock = (page: Page) => page.getByTestId("playback-time");
const summary = (page: Page) => page.getByTestId("board-summary");

async function openBoard(page: Page) {
  if (!SHOTS) await fakeMapImages(page);
  await page.goto("/");
  await expect(stage(page)).toBeVisible();
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
  await expect(clock(page)).toHaveText("0:00.0");
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Non-transparent pixels on the whole canvas of one layer. */
async function ink(page: Page, layer: string): Promise<number> {
  return page.evaluate((name) => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      `[data-testid=board-stage] canvas[data-board-layer=${name}]`,
    )!;
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
    return n;
  }, layer);
}

/** Seconds from the "m:ss.s" readout. */
async function seconds(page: Page): Promise<number> {
  const [m, s] = ((await clock(page).textContent()) ?? "0:00.0").split(":");
  return Number(m) * 60 + Number(s);
}

async function scrubTo(page: Page, fraction: number) {
  const box = (await page.getByTestId("scrubber").boundingBox())!;
  await page.mouse.click(box.x + box.width * fraction, box.y + 20);
}

/** Round 2 (96 s long), paused at about 27 s. */
async function pauseInRoundTwo(page: Page) {
  await page.keyboard.press("]");
  await expect(page.getByRole("button", { name: /^Round 2/ })).toHaveAttribute("aria-current", "true");
  await scrubTo(page, 0.28);
  await expect.poll(() => seconds(page)).toBeGreaterThan(25);
  expect(await seconds(page)).toBeLessThan(29);
}

async function centreOf(page: Page) {
  const box = (await stage(page).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function writeNote(page: Page, at: { x: number; y: number }, text: string) {
  await page.keyboard.press("n");
  await page.mouse.click(at.x, at.y);
  await page.getByTestId("note-editor").fill(text);
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await expect(page.getByTestId("note-editor")).toHaveCount(0);
}

test("a note written with Pin new items on shows only around its moment, and the panel jumps back to it", async ({
  page,
  baseURL,
}) => {
  const hosts = watchExternalHosts(page, baseURL);
  await openBoard(page);
  await pauseInRoundTwo(page);
  const pausedAt = await seconds(page);

  // Off by default: nothing is pinned until the person asks for it.
  const mode = page.getByTestId("pin-new-items");
  await expect(mode).toHaveAttribute("aria-checked", "false");
  await mode.click();
  await expect(mode).toHaveAttribute("aria-checked", "true");

  const { x, y } = await centreOf(page);
  await writeNote(page, { x: x - 60, y: y - 120 }, "Hold the long angle");
  await expect(summary(page)).toHaveAttribute("data-notes", "1");
  await expect(summary(page)).toHaveAttribute("data-undo-steps", "1");
  await expect.poll(() => ink(page, "notes")).toBeGreaterThan(300);

  // The note is in the panel, pinned to this moment.
  const panel = page.getByTestId("notes-panel");
  const row = panel.getByTestId("notes-pinned").getByTestId("notes-row");
  await expect(row).toContainText("Hold the long angle");
  await expect(row).toContainText(/Round 2 - 0:2\d/);
  await expect(page.getByTestId("pin-marker")).toHaveCount(1);
  await shot(page, "01-pinned-note-and-marker");

  // Scrub away: the note is gone from the map (and cannot be clicked), the panel still lists it.
  await scrubTo(page, 0.9);
  await expect.poll(() => ink(page, "notes")).toBe(0);
  await expect(row).toContainText("Hold the long angle");
  await shot(page, "02-scrubbed-away");

  // Back from the panel: paused at the pinned moment, selected, and visible again.
  await row.getByTestId("notes-jump").click();
  await expect.poll(() => ink(page, "notes")).toBeGreaterThan(300);
  expect(Math.abs((await seconds(page)) - pausedAt)).toBeLessThan(1.5);
  await expect(summary(page)).toHaveAttribute("data-selected", "1");
  await expect(page.getByTestId("pin-bar")).toBeVisible();
  await expect(page.getByTestId("pin-moment")).toContainText("Round 2");
  await expect(page.getByTestId("pin-badge")).toHaveCount(1);
  await shot(page, "03-jumped-back-with-pin-bar");

  if (!SHOTS) expect(new Set(hosts)).toEqual(new Set([MAP_IMAGE_HOST]));
});

test("an existing arrow is pinned from the pin bar, goes away with time and comes back from its marker", async ({
  page,
}) => {
  await openBoard(page);
  await pauseInRoundTwo(page);
  const { x, y } = await centreOf(page);

  await page.keyboard.press("a");
  await page.mouse.move(x - 160, y + 40);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press("v");
  await expect(summary(page)).toHaveAttribute("data-drawings", "1");
  await expect.poll(() => ink(page, "drawings")).toBeGreaterThan(300);

  // An unpinned arrow does not care about time.
  await scrubTo(page, 0.9);
  await expect.poll(() => ink(page, "drawings")).toBeGreaterThan(300);
  await scrubTo(page, 0.28);

  // Select it and pin it: one undo step.
  await page.mouse.click(x - 50, y + 40);
  await expect(summary(page)).toHaveAttribute("data-selected", "1");
  const stepsBefore = Number(await summary(page).getAttribute("data-undo-steps"));
  await page.getByTestId("pin-toggle").click();
  await expect(page.getByTestId("pin-toggle")).toHaveAttribute("aria-pressed", "true");
  await expect(summary(page)).toHaveAttribute("data-undo-steps", String(stepsBefore + 1));
  await expect(page.getByTestId("pin-marker")).toHaveCount(1);
  await shot(page, "04-pin-bar-on-an-arrow");

  await scrubTo(page, 0.9);
  await expect.poll(() => ink(page, "drawings")).toBe(0);
  await expect(page.getByTestId("pin-bar")).toHaveCount(0); // it left the selection with its moment

  await page.getByTestId("pin-marker").click();
  await expect.poll(() => ink(page, "drawings")).toBeGreaterThan(300);
  await expect(summary(page)).toHaveAttribute("data-selected", "1");

  // A wider window keeps it for longer.
  await page.getByRole("radio", { name: "Whole round" }).click();
  await scrubTo(page, 0.9);
  await expect.poll(() => ink(page, "drawings")).toBeGreaterThan(300);
});

test("copying a moment puts one agent token per known player on the board, in one undo step", async ({
  page,
}) => {
  await openBoard(page);
  await pauseInRoundTwo(page);
  await expect.poll(() => ink(page, "tokens")).toBe(0);

  await page.getByTestId("moment-bar").getByTestId("copy-moment").click();
  await expect(summary(page)).toHaveAttribute("data-tokens", "10");
  await expect(summary(page)).toHaveAttribute("data-undo-steps", "1");
  await expect(summary(page)).toHaveAttribute("data-selected", "10");
  await expect.poll(() => ink(page, "tokens")).toBeGreaterThan(1000);
  await expect(page.getByTestId("copy-report")).toContainText(
    /Copied 10 player positions from round 2, 0:2\d/,
  );
  await shot(page, "05-copied-moment");

  // The copies are ordinary annotations: always shown, so they stay when time moves.
  await scrubTo(page, 0.9);
  await expect.poll(() => ink(page, "tokens")).toBeGreaterThan(1000);

  // With items on the board the button asks where to put the next copy.
  await page.getByTestId("moment-bar").getByTestId("copy-moment").click();
  await expect(page.getByTestId("copy-moment-here")).toBeVisible();
  await expect(page.getByTestId("copy-moment-new")).toBeVisible();
  await shot(page, "06-copy-menu");
  await page.getByTestId("copy-moment-new").click();
  await expect(summary(page)).toHaveAttribute("data-undo-steps", "1");
  await expect(summary(page)).toHaveAttribute("data-tokens", /^(?:[1-9]|10)$/);
});

test("pins survive a reload", async ({ page }) => {
  await openBoard(page);
  await pauseInRoundTwo(page);
  const { x, y } = await centreOf(page);
  await page.getByTestId("pin-new-items").click();
  await writeNote(page, { x: x + 20, y: y - 100 }, "Smoke the stairs");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  await page.reload();
  await expect(stage(page)).toBeVisible();
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
  await expect(clock(page)).toHaveText("0:00.0");

  // Round 1 on screen: the pinned note is listed but not drawn.
  const row = page.getByTestId("notes-pinned").getByTestId("notes-row");
  await expect(row).toContainText("Smoke the stairs");
  await expect(row).toContainText(/Round 2 - 0:2\d/);
  await expect.poll(() => ink(page, "notes")).toBe(0);
  await expect(page.getByTestId("match-banner")).toHaveCount(0);

  await row.getByTestId("notes-jump").click();
  await expect.poll(() => ink(page, "notes")).toBeGreaterThan(300);
});

test("a board pinned to another match lists its pins, draws none and says which match it needs", async ({
  page,
}) => {
  const board = {
    schema_version: "0.1.0",
    id: "board-for-another-match",
    name: "Scouting plan",
    map: { id: "7eaecc1b-4337-bbf6-6ab9-04b8f06b3319", name: "Ascent" },
    orientation: "attack",
    created_at: "2026-11-20T10:00:00.000Z",
    updated_at: "2026-11-20T10:00:00.000Z",
    match_ref: { match_id: "scrim-2026-11-20", source_kind: "vrf" },
    items: [
      {
        kind: "note",
        id: "pinned-note",
        text: "Their A split starts at 0:20",
        x: 4000,
        y: -2000,
        color: "#FFE14D",
        pin: { round: 4, t_ms: 20000, window_ms: 5000 },
      },
      {
        kind: "note",
        id: "free-note",
        text: "Always check lamps",
        x: 6000,
        y: -4000,
        color: "#FFFFFF",
        pin: null,
      },
    ],
  };
  await page.addInitScript((doc) => {
    localStorage.setItem(`motif-scout:board:${doc.id}`, JSON.stringify(doc));
    localStorage.setItem("motif-scout:last-open-board", doc.id);
  }, board);
  await openBoard(page);

  const banner = page.getByTestId("match-banner");
  await expect(banner).toContainText("Match not loaded");
  await expect(banner).toContainText("match scrim-2026-11-20 (vrf)");
  await expect(banner).toContainText("match synthetic-ascent-001 is loaded");
  const pinned = page.getByTestId("notes-pinned").getByTestId("notes-row");
  await expect(pinned).toContainText("Their A split starts at 0:20");
  await expect(pinned.getByTestId("notes-jump")).toBeDisabled();
  await expect(page.getByTestId("notes-always")).toContainText("Always check lamps");
  await expect(page.getByTestId("pin-marker")).toHaveCount(0);
  // Only the always-shown note is on the map.
  await expect.poll(() => ink(page, "notes")).toBeGreaterThan(100);
  const withOne = await ink(page, "notes");
  await pinned.getByText("Their A split starts at 0:20").click();
  await expect(summary(page)).toHaveAttribute("data-selected", "0");
  expect(await ink(page, "notes")).toBe(withOne);
  // Pinning to this match is refused while the board's pins belong to the other one.
  await expect(page.getByTestId("pin-new-items")).toBeDisabled();
  await shot(page, "07-match-not-loaded");
});

test("screenshots for review (only with NOTES_SHOTS set)", async ({ page }) => {
  test.skip(!SHOTS, "set NOTES_SHOTS to a folder to take them");
  await page.setViewportSize({ width: 1100, height: 720 });
  await openBoard(page);
  await pauseInRoundTwo(page);
  // The token palette is open and a token is selected: the bars stay clear of the palette and each other.
  await page.getByRole("button", { name: "Tokens" }).click();
  await page.getByRole("button", { name: "Omen", exact: true }).click();
  const { x, y } = await centreOf(page);
  await page.mouse.click(x + 40, y - 40);
  await page.keyboard.press("Escape");
  await page.keyboard.press("v");
  await page.mouse.click(x + 40, y - 40);
  await page.getByTestId("pin-toggle").click();
  await shot(page, "08-narrow-with-palette");
});
