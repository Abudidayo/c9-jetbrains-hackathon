import { expect, test } from "@playwright/test";
import { hostedStartPath } from "../src/hostedStart";

const message = "Getting the sample game ready. This can take up to a minute when the site has been quiet.";

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 800 }]) {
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
      page.getByRole("region", { name: "Round selection" }),
      page.getByRole("complementary", { name: "Tools" }),
    ]) {
      const bounds = await control.boundingBox();
      expect(bounds).not.toBeNull();
      expect(pill!.y + pill!.height).toBeLessThanOrEqual(bounds!.y);
    }
    await page.screenshot({ path: testInfo.outputPath(`review-waiting-${size}.png`) });
    // The line scrolls with the page, so scrolling never slides the review's tabs under it.
    await page.evaluate(() => window.scrollBy(0, 400));
    if (viewport.width < 600) await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await expect(notice).toHaveCSS("position", "static");
    const scrolledPill = await notice.boundingBox();
    const tab = await page.getByRole("tab", { name: "Replay" }).boundingBox();
    expect(scrolledPill).not.toBeNull();
    expect(tab).not.toBeNull();
    expect(scrolledPill!.y + scrolledPill!.height).toBeLessThanOrEqual(tab!.y);
    releaseRound();
    await expect(page.getByRole("list", { name: "Events in this round" })).toBeVisible();
    await expect(notice).toBeHidden();
  });
}
