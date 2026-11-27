import { expect, test, type Page } from "@playwright/test";
import { FAKE_MAP_RGB, MAP_IMAGE_HOST, fakeMapImages, watchExternalHosts } from "./fakeMapImage";

const stage = (page: Page) => page.getByTestId("board-stage");
const zoom = (page: Page) => page.getByTestId("zoom-readout");

async function openBoard(page: Page) {
  await fakeMapImages(page);
  await page.goto("/");
  await expect(stage(page)).toBeVisible();
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
}

async function centreOf(page: Page) {
  const box = await stage(page).boundingBox();
  if (!box) throw new Error("no stage");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

/** RGB of the pixel at a CSS position of the stage, read from the map layer's canvas. */
async function pixelAt(page: Page, cssX: number, cssY: number): Promise<number[]> {
  return page.evaluate(
    ([x, y]) => {
      const canvas = document.querySelector<HTMLCanvasElement>("[data-testid=board-stage] canvas");
      if (!canvas) throw new Error("no canvas");
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      const data = canvas
        .getContext("2d")!
        .getImageData(Math.round(x! * ratio), Math.round(y! * ratio), 1, 1).data;
      return [data[0]!, data[1]!, data[2]!, data[3]!];
    },
    [cssX, cssY],
  );
}

test("the stage renders the map image on a canvas that can be exported", async ({ page }) => {
  await openBoard(page);
  const { box } = await centreOf(page);
  const canvases = await stage(page).locator("canvas").count();
  expect(canvases).toBeGreaterThanOrEqual(2); // one per layer: map, callouts
  await expect.poll(() => pixelAt(page, box.width / 2, box.height / 2)).toEqual([...FAKE_MAP_RGB, 255]);
  // crossOrigin="anonymous" keeps the canvas clean, so exporting works.
  const exported = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("[data-testid=board-stage] canvas")!;
    return canvas.toDataURL("image/png").slice(0, 22);
  });
  expect(exported).toBe("data:image/png;base64,");
});

test("wheel zoom changes the zoom readout and reset restores it", async ({ page }) => {
  await openBoard(page);
  await expect(zoom(page)).toHaveText("100%");
  const { x, y } = await centreOf(page);
  await page.mouse.move(x + 80, y - 40);
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
  await expect(zoom(page)).not.toHaveText("100%");
  const zoomed = Number.parseInt((await zoom(page).textContent()) ?? "0", 10);
  expect(zoomed).toBeGreaterThan(100);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 100);
  await expect
    .poll(async () => Number.parseInt((await zoom(page).textContent()) ?? "0", 10))
    .toBeLessThan(zoomed);

  await page.getByRole("button", { name: "Reset view" }).click();
  await expect(zoom(page)).toHaveText("100%");
});

test("zoom buttons and keys work, and the cursor point stays put under the wheel", async ({ page }) => {
  await openBoard(page);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(zoom(page)).toHaveText("125%");
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect(zoom(page)).toHaveText("100%");
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await expect(zoom(page)).toHaveText("156%");
  await page.keyboard.press("0");
  await expect(zoom(page)).toHaveText("100%");

  // The debug readout (backtick) shows the game point under the cursor; zooming at the cursor must not move it.
  await page.keyboard.press("`");
  const readout = page.getByTestId("debug-readout");
  const { x, y } = await centreOf(page);
  await page.mouse.move(x + 120, y + 60);
  await expect(readout).toContainText("x ");
  const before = await readout.textContent();
  await page.mouse.wheel(0, -100);
  await expect(zoom(page)).not.toHaveText("100%");
  await expect(readout).toHaveText(before ?? "");
});

test("dragging pans with the select tool, and the map cannot be lost", async ({ page }) => {
  await openBoard(page);
  const { x, y } = await centreOf(page);
  const before = await pixelAt(page, 20, 20);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 600, y - 400, { steps: 6 });
  await page.mouse.up();
  // Dragging far to the top left leaves part of the map in view.
  // The canvas redraws on the next animation frame, so poll instead of reading once.
  await expect.poll(() => pixelAt(page, 24, 24)).not.toEqual(before);
  await page.getByRole("button", { name: "Reset view" }).click();
  await expect.poll(() => pixelAt(page, 20, 20)).toEqual(before);
});

test("the map picker switches map and turns the view to that map's attacker side", async ({ page }) => {
  await openBoard(page);
  await expect(stage(page)).toHaveAttribute("data-map", "Ascent");
  await expect(stage(page)).toHaveAttribute("data-rotation", "90");
  await page.getByTestId("map-picker").selectOption({ label: "Icebox" });
  await expect(stage(page)).toHaveAttribute("data-map", "Icebox");
  await expect(stage(page)).toHaveAttribute("data-rotation", "270");
  await page.getByTestId("map-picker").selectOption({ label: "Bind" });
  await expect(stage(page)).toHaveAttribute("data-rotation", "0");
  await expect(zoom(page)).toHaveText("100%");
});

test("the side flip turns the view by 180 degrees", async ({ page }) => {
  await openBoard(page);
  await page.keyboard.press("`");
  const readout = page.getByTestId("debug-readout");
  const { x, y } = await centreOf(page);
  await page.mouse.move(x + 120, y);
  await expect(readout).toContainText("x ");
  const attack = await readout.textContent();

  await page.getByRole("radio", { name: "Defense" }).click();
  await expect(page.getByRole("radio", { name: "Defense" })).toBeChecked();
  await expect(stage(page)).toHaveAttribute("data-rotation", "270");
  await page.mouse.move(x + 121, y);
  await page.mouse.move(x + 120, y);
  await expect(readout).not.toHaveText(attack ?? "");

  await page.getByRole("radio", { name: "Attack" }).click();
  await expect(stage(page)).toHaveAttribute("data-rotation", "90");
});

test("an empty board changes map without a confirmation dialog", async ({ page }) => {
  await openBoard(page);
  await page.getByTestId("map-picker").selectOption({ label: "Haven" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(stage(page)).toHaveAttribute("data-map", "Haven");
});

test("the callout toggle hides and shows the names", async ({ page }) => {
  await openBoard(page);
  const toggle = page.getByRole("button", { name: "Callouts" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
});

test("only the map image host is ever contacted", async ({ page, baseURL }) => {
  const hosts = watchExternalHosts(page, baseURL);
  await openBoard(page);
  await page.getByTestId("map-picker").selectOption({ label: "Lotus" });
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
  expect(new Set(hosts)).toEqual(new Set([MAP_IMAGE_HOST]));
});
