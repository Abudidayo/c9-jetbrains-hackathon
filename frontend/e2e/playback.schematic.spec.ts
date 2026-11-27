import { expect, test } from "@playwright/test";
import { watchExternalHosts } from "./fakeMapImage";

// Runs against the build made with VITE_MAP_IMAGES=off: playing a round must not request anything external, and the
// dots are coloured discs with initials instead of agent icons.
test("plays a round with no Riot art and no external request", async ({ page, baseURL }) => {
  const consoleErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => consoleErrors.push(e.message));
  const external = watchExternalHosts(page, baseURL);

  await page.goto("/");
  await expect(page.getByTestId("playback-time")).toHaveText("0:00.0");
  await page.getByRole("button", { name: "Show" }).click();
  await page.getByRole("checkbox", { name: "Ability casts" }).check();
  await page.keyboard.press("Escape");
  await page.getByRole("radio", { name: "4x" }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect
    .poll(async () => {
      const text = (await page.getByTestId("playback-time").textContent()) ?? "0:00.0";
      return Number(text.split(":")[1]);
    })
    .toBeGreaterThan(10);

  const painted = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      "[data-testid=board-stage] canvas[data-board-layer=playback]",
    )!;
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    let opaque = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) opaque++;
    return opaque;
  });
  expect(painted).toBeGreaterThan(500);
  expect(external).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
