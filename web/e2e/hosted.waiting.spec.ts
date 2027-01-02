import { expect, test } from "@playwright/test";
import { hostedStartPath } from "../src/hostedStart";

const message = "Getting the sample game ready. This can take up to a minute.";

const sizes = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 800 }];

for (const viewport of sizes) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`the waiting notice clears as the sample wakes up at ${size}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    let waking = true;
    let releaseRound!: () => void;
    const roundReady = new Promise<void>((resolve) => { releaseRound = resolve; });
    await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
      if (waking) {
        await route.fulfill({ status: 502, body: "Proxy unavailable" });
        return;
      }
      if (new URL(route.request().url()).pathname.includes("/rounds/")) await roundReady;
      await route.continue();
    });

    await page.goto(hostedStartPath);
    const notice = page.getByRole("status").getByText(message, { exact: true });
    await expect(notice).toBeVisible();
    await expect(page.getByText("Loading game...", { exact: true })).toBeAttached();
    await page.screenshot({ path: testInfo.outputPath(`waiting-${size}.png`) });
    waking = false;
    await expect(page.getByRole("tab", { name: "Replay" })).toBeVisible();
    await expect(notice).toBeHidden();

    // Once the review opens, keep its round request pending to check the line alongside the controls.
    await expect(notice).toBeVisible();
    const pill = await notice.boundingBox();
    expect(pill).not.toBeNull();
    for (const control of [
      ...await page.getByRole("tab").all(),
      page.getByRole("region", { name: "Round player" }),
      page.getByRole("toolbar", { name: "Drawing tools" }),
    ]) {
      const bounds = await control.boundingBox();
      expect(bounds).not.toBeNull();
      expect(pill!.y + pill!.height <= bounds!.y || bounds!.y + bounds!.height <= pill!.y
        || pill!.x + pill!.width <= bounds!.x || bounds!.x + bounds!.width <= pill!.x).toBe(true);
    }
    await page.screenshot({ path: testInfo.outputPath(`review-waiting-${size}.png`) });
    releaseRound();
    await expect(page.getByRole("group", { name: "What happened" })).toBeVisible();
    await expect(notice).toBeHidden();
  });
}

test("nothing moves under the pointer when a round is slow to come", async ({ page }) => {
  await page.goto(hostedStartPath);
  await expect(page.getByRole("group", { name: "What happened" })).toBeVisible();
  let answer!: () => void;
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route((url) => url.pathname.endsWith("/rounds/2"), async (route) => { await held; await route.continue(); });
  const heatmap = page.getByRole("tab", { name: "Heatmap" });
  const before = (await heatmap.boundingBox())!;
  await page.getByRole("button", { name: "Next round" }).click();
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await expect(page.getByRole("status").getByText(message, { exact: true })).toBeVisible();
  expect(await heatmap.boundingBox()).toEqual(before);
  await page.mouse.up();
  await expect(heatmap).toHaveAttribute("aria-selected", "true");
  answer();
});
