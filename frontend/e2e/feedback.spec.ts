import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { MAP_IMAGE_HOST, fakeMapImages, watchExternalHosts } from "./fakeMapImage";

// The Feedback tab on the sample match: the observations read from the match, a click on a moment moves playback
// there, the selected observation is drawn on the map and can be put on the board as a pinned note.

/** Set to a folder to also take screenshots; unset in normal runs. */
const SHOTS = process.env.FEEDBACK_SHOTS;

const stage = (page: Page) => page.getByTestId("board-stage");
const timeline = (page: Page) => page.getByRole("region", { name: "Timeline" });
const panel = (page: Page) => page.getByRole("tabpanel", { name: "Feedback" });
const ORDER = /Team Alpha cast Omen Dark Cover, then KAY\/O FLASH\/drive, then Jett Tailwind/;
const orderCard = (page: Page) => panel(page).getByRole("listitem").filter({ hasText: ORDER });

async function open(page: Page) {
  await fakeMapImages(page);
  await page.goto("/");
  await expect(stage(page)).toBeVisible();
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
  await page.getByRole("tab", { name: "Feedback" }).click();
  await expect(panel(page)).toBeVisible();
}

/** Non-transparent pixels on one layer's canvas. */
async function paintedPixels(page: Page, layer: string): Promise<number> {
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

async function shot(page: Page, name: string, target = page) {
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await target.screenshot({ path: `${SHOTS}/${name}.png` });
  }
}

test("reads the sample match, jumps to a moment, highlights it and adds it to the notes", async ({
  page,
  baseURL,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(e.message));
  const hosts = watchExternalHosts(page, baseURL);
  await open(page);

  // What the panel says it is, and the observation read from the match.
  await expect(
    panel(page).getByText(
      "These describe this match only (3 rounds). They are counts, not tested against other teams.",
    ),
  ).toBeVisible();
  await expect(panel(page).getByText("Source: Synthetic sample")).toBeVisible();
  await expect(panel(page).getByText(/in the first 40 s of 2 of 3 attack rounds\./)).toBeVisible();
  await expect(orderCard(page)).toHaveCount(1);
  await expect(orderCard(page).getByText("Opening utility order")).toBeVisible();
  await shot(page, "01-collapsed");

  // Nothing is drawn until a card is selected.
  expect(await paintedPixels(page, "feedback-highlight")).toBe(0);

  // Open the card, click a moment: playback is on that round and time, paused.
  await orderCard(page).getByRole("button", { name: "Show rounds" }).click();
  await expect(orderCard(page).getByText("Round 2 - Team Beta won")).toBeVisible();
  await page.getByRole("button", { name: /^Round 2, 0:30: KAY\/O FLASH\/drive cast/ }).click();
  await expect(page.getByTestId("playback-round")).toHaveText("Round 2 of 3");
  await expect(page.getByTestId("playback-time")).toHaveText("0:30.0");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Round 2, 0:30:/ })).toHaveAttribute("aria-current", "true");

  // The moment's card is selected and drawn on the map.
  await expect(orderCard(page).getByRole("button", { pressed: true })).toBeVisible();
  await expect.poll(() => paintedPixels(page, "feedback-highlight")).toBeGreaterThan(300);
  await shot(page, "02-expanded-selected");

  // The highlight follows the round on screen: the observation has no round 3, so nothing is drawn there.
  await timeline(page)
    .getByRole("button", { name: /^Round 3,/ })
    .click();
  await expect(page.getByTestId("playback-round")).toHaveText("Round 3 of 3");
  await expect.poll(() => paintedPixels(page, "feedback-highlight")).toBe(0);
  await timeline(page)
    .getByRole("button", { name: /^Round 1,/ })
    .click();
  await expect.poll(() => paintedPixels(page, "feedback-highlight")).toBeGreaterThan(300);

  // The pips: round 3 was not seen, and its pip goes to the round start.
  const pips = orderCard(page).getByRole("group", { name: "Rounds, 2 of 3 seen" });
  await expect(pips.getByRole("button")).toHaveCount(3);
  await pips.getByRole("button", { name: /^Round 3, not seen/ }).click();
  await expect(page.getByTestId("playback-round")).toHaveText("Round 3 of 3");
  await expect(page.getByTestId("playback-time")).toHaveText("0:00.0");
  await expect(pips.getByRole("button", { name: /^Round 3,/ })).toHaveAttribute("aria-current", "true");

  // Escape clears the selection and the highlight.
  await orderCard(page).getByRole("button", { name: "Hide rounds" }).focus();
  await page.keyboard.press("Escape");
  await expect(orderCard(page).getByRole("button", { pressed: true })).toHaveCount(0);
  await expect.poll(() => paintedPixels(page, "feedback-highlight")).toBe(0);

  // Add to notes: a note appears on the notes layer, at the first moment, shown while playback is near it.
  await pips.getByRole("button", { name: /^Round 1, seen/ }).click();
  await expect(page.getByTestId("playback-time")).toHaveText("0:24.0");
  expect(await paintedPixels(page, "notes")).toBe(0);
  await orderCard(page).getByRole("button", { name: "Add to notes" }).click();
  await expect(orderCard(page).getByRole("button", { name: "Added to notes" })).toBeVisible();
  await expect.poll(() => paintedPixels(page, "notes")).toBeGreaterThan(300);
  await shot(page, "03-added-to-notes");

  // Undo takes the note off again.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => paintedPixels(page, "notes")).toBe(0);

  expect([...new Set(hosts)]).toEqual([MAP_IMAGE_HOST]);
  expect(consoleErrors).toEqual([]);
});

test("filters the list and keeps the filter when the Notes tab is opened and closed", async ({ page }) => {
  await open(page);
  await expect(
    panel(page)
      .getByRole("listitem")
      .filter({ hasText: /Team Alpha|Team Beta/ }),
  ).toHaveCount(3);
  await panel(page).getByRole("button", { name: "Team Beta", exact: true }).click();
  await expect(orderCard(page)).toHaveCount(0);
  await expect(panel(page).getByText(/Cypher Spycam was cast from/)).toBeVisible();
  await shot(page, "04-filtered");

  await page.getByRole("tab", { name: "Notes" }).click();
  await page.getByRole("tab", { name: "Feedback" }).click();
  await expect(panel(page).getByRole("button", { name: "Team Beta", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await panel(page).getByRole("button", { name: "Attack", exact: true }).click();
  await expect(
    panel(page).getByRole("heading", { name: "No observations match these filters" }),
  ).toBeVisible();
  await shot(page, "05-no-match-for-filters");
});

test("scrolls inside the panel and keeps the scope notice in view", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  await open(page);
  const list = panel(page).locator("div[class*=scroll]");
  await expect(list).toBeVisible();
  const notice = panel(page).getByText(/These describe this match only/);
  // A toggle changes its name when opened, so the first "Show rounds" is a new one each time.
  for (let i = 0; i < 3; i++) await panel(page).getByRole("button", { name: "Show rounds" }).first().click();
  const box = async () => (await notice.boundingBox())!;
  const before = await box();
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const after = await box();
  expect(after.y).toBe(before.y);
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
});
