import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { MAP_IMAGE_HOST, fakeMapImages, watchExternalHosts } from "./fakeMapImage";

// The features meet here: a token placed by the palette is moved and deleted by the select tool, drawn over, saved and
// reopened, all while a round plays underneath.

/** Set to a folder to take screenshots with the real map art (needs network); unset in normal runs. */
const SHOTS = process.env.INTEGRATION_SHOTS;
const stage = (page: Page) => page.getByTestId("board-stage");

async function openBoard(page: Page) {
  if (!SHOTS) await fakeMapImages(page);
  await page.goto("/");
  await expect(stage(page)).toBeVisible();
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
}

async function fromCentre(page: Page, dx: number, dy: number) {
  const box = (await stage(page).boundingBox())!;
  return {
    page: { x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 + dy },
    local: { x: box.width / 2 + dx, y: box.height / 2 + dy },
  };
}

/** Non-transparent pixels of one layer's canvas within `radius` CSS px of a stage point. */
async function painted(
  page: Page,
  layer: string,
  at: { x: number; y: number },
  radius = 20,
): Promise<number> {
  return page.evaluate(
    ([name, cx, cy, r]) => {
      const canvas = document.querySelector<HTMLCanvasElement>(
        `[data-testid=board-stage] canvas[data-board-layer=${name}]`,
      )!;
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      const size = Math.round(r * 2 * ratio);
      const data = canvas
        .getContext("2d")!
        .getImageData(Math.round((cx - r) * ratio), Math.round((cy - r) * ratio), size, size).data;
      let n = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) n++;
      return n;
    },
    [layer, at.x, at.y, radius] as const,
  );
}

async function placeOmen(page: Page, dx: number, dy: number) {
  await page.getByRole("button", { name: "Tokens" }).click();
  await page.getByRole("button", { name: "Omen", exact: true }).click();
  const at = await fromCentre(page, dx, dy);
  await page.mouse.click(at.page.x, at.page.y);
  await expect.poll(() => painted(page, "tokens", at.local)).toBeGreaterThan(300);
  await page.keyboard.press("Escape");
  return at;
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

test("a placed token is moved, deleted and restored by the select tool", async ({ page, baseURL }) => {
  const hosts = watchExternalHosts(page, baseURL);
  await openBoard(page);
  const start = await placeOmen(page, 150, -80);
  const end = await fromCentre(page, -120, 60);

  await page.keyboard.press("v");
  await drag(page, start.page, end.page);
  await expect.poll(() => painted(page, "tokens", end.local)).toBeGreaterThan(300);
  await expect.poll(() => painted(page, "tokens", start.local)).toBe(0);

  await page.keyboard.press("Delete");
  await expect.poll(() => painted(page, "tokens", end.local)).toBe(0);

  await page.keyboard.press("Control+z"); // the delete
  await expect.poll(() => painted(page, "tokens", end.local)).toBeGreaterThan(300);
  await page.keyboard.press("Control+z"); // the move, as one step
  await expect.poll(() => painted(page, "tokens", start.local)).toBeGreaterThan(300);
  await expect.poll(() => painted(page, "tokens", end.local)).toBe(0);

  if (!SHOTS) expect(new Set(hosts)).toEqual(new Set([MAP_IMAGE_HOST]));
});

test("drawing works while a round plays, and survives a reload with the token", async ({ page }) => {
  await openBoard(page);
  const token = await placeOmen(page, 160, 90);

  await page.keyboard.press("a");
  const from = await fromCentre(page, -200, -120);
  const to = await fromCentre(page, -60, -40);
  await page.keyboard.press("Space"); // start playback, then draw over it
  await drag(page, from.page, to.page);
  const middle = { x: (from.local.x + to.local.x) / 2, y: (from.local.y + to.local.y) / 2 };
  await expect.poll(() => painted(page, "drawings", middle, 8)).toBeGreaterThan(20);
  await page.keyboard.press("Space");

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/board.png` });
  }

  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(stage(page)).toBeVisible();
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
  await expect.poll(() => painted(page, "tokens", token.local)).toBeGreaterThan(300);
  await expect.poll(() => painted(page, "drawings", middle, 8)).toBeGreaterThan(20);
});
