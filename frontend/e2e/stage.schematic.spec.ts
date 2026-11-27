import { expect, test } from "@playwright/test";
import { watchExternalHosts } from "./fakeMapImage";

// Runs against the build made with VITE_MAP_IMAGES=off (see playwright.config.ts): no Riot art anywhere.
test("draws the schematic and makes no external request at all", async ({ page, baseURL }) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  const external = watchExternalHosts(page, baseURL);

  await page.goto("/");
  const stage = page.getByTestId("board-stage");
  await expect(stage).toBeVisible();
  await expect(page.getByTestId("map-schematic-notice")).toHaveText("Schematic view");
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
  await expect(stage.locator("canvas").first()).toBeVisible();

  // The grid is really drawn: the map layer's canvas is not blank.
  const painted = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("[data-testid=board-stage] canvas")!;
    const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) opaque++;
    return opaque / (data.length / 4);
  });
  expect(painted).toBeGreaterThan(0.1);

  // Everything still works on the schematic: zoom, map change, side flip.
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.getByTestId("zoom-readout")).toHaveText("125%");
  await page.getByTestId("map-picker").selectOption({ label: "Bind" });
  await expect(stage).toHaveAttribute("data-map", "Bind");
  await expect(page.getByTestId("map-schematic-notice")).toBeVisible();
  await page.getByRole("radio", { name: "Defense" }).click();
  await expect(stage).toHaveAttribute("data-rotation", "180");

  expect(external).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
