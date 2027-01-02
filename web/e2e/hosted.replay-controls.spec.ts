import { expect, test } from "@playwright/test";
import { expectRound, openSettings, roundChip, roundLoaded } from "./support/roundPlayer";

const game = "/library/games/showmatch.1.ascent";

test("a kill tip leaves with its round and focus moves to the round picker", async ({ page }) => {
  await page.goto(`${game}?round=7&seconds=47`);
  const kill = page.getByRole("button", { name: "Quill killed Pell, 1:12" });
  const tip = page.locator(".round-player-tip");
  await kill.focus();
  await expect(tip).toContainText("Quill");
  await page.keyboard.press("]");
  await expectRound(page, 8);
  await roundLoaded(page);
  await expect(tip).toBeHidden();
  await expect(page.getByRole("button", { name: /Round 8 of .*pick a round/ })).toBeFocused();

  await page.locator(".round-player-mark[data-kind=kill]").first().hover();
  await expect(tip).toBeVisible();
  await page.getByRole("tab", { name: "Utility" }).focus();
  await page.keyboard.press("Enter");
  await expect(tip).toBeHidden();
});

test("Space activates settings, tabs and round choices without toggling playback", async ({ page }) => {
  await page.goto(`${game}?round=7&seconds=47`);
  await roundLoaded(page);
  const settings = await openSettings(page);
  const play = page.getByRole("button", { name: "Play", exact: true });
  const mapKey = settings.locator("summary").filter({ hasText: "Map key" });
  // The line comes in with the map's own key, a moment after the pop-up.
  await expect(mapKey).toBeVisible();
  await mapKey.press("Space");
  await expect(mapKey.locator("..")).toHaveAttribute("open", "");
  await expect(play).toBeEnabled();
  const more = settings.locator("summary").filter({ hasText: "More map settings" });
  await more.press("Space");
  await expect(more.locator("..")).toHaveAttribute("open", "");
  await expect(play).toBeEnabled();
  const names = settings.getByRole("switch", { name: "Player names" });
  await names.press("Space");
  await expect(names).toHaveAttribute("aria-checked", "true");
  await expect(play).toBeEnabled();
  await page.keyboard.press("Escape");
  const replay = page.getByRole("tab", { name: "Replay" });
  await replay.press("Space");
  await expect(replay).toHaveAttribute("aria-selected", "true");
  await expect(play).toBeEnabled();
  const chip = await roundChip(page, 5);
  await chip.getByRole("radio").press("Space");
  await expectRound(page, 5);
  await expect(play).toBeEnabled();
});

test("the Settings gear uses the round player's tip and hides it when open", async ({ page }) => {
  await page.goto(game);
  const gear = page.getByRole("button", { name: "Settings", exact: true });
  const tip = page.locator(".round-player-tip");
  await gear.hover();
  await expect(tip).toHaveText("Settings");
  await expect(gear).not.toHaveAttribute("title");
  await gear.click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await expect(tip).toBeHidden();
  await gear.hover();
  await expect(tip).toBeHidden();
  await page.keyboard.press("Escape");
  await gear.blur();
  await gear.focus();
  await expect(tip).toHaveText("Settings");
});

for (const [width, height] of [[1440, 600], [844, 390], [390, 844]]) {
  test(`Settings never covers its own gear with everything in it open, at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(game);
    const gear = page.getByRole("button", { name: "Settings", exact: true });
    const settings = await openSettings(page);
    for (const name of ["More map settings", "Map key"]) {
      await settings.locator("summary").filter({ hasText: name }).click();
    }
    await expect.poll(async () => {
      const [pop, button] = [await settings.boundingBox(), await gear.boundingBox()];
      return pop!.y >= 0 && pop!.y + pop!.height <= height
        && (pop!.y + pop!.height <= button!.y || pop!.y >= button!.y + button!.height);
    }).toBe(true);
    await settings.locator("details").last().locator(":scope > :last-child").scrollIntoViewIfNeeded();
    await expect(settings.locator("details").last().locator(":scope > :last-child")).toBeInViewport();
    await gear.click();
    await expect(settings).toBeHidden();
  });
}

test("a focused kill tip follows its mark when the player shrinks and grows", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto(game);
  await roundLoaded(page);
  const mark = page.locator(".round-player-mark[data-kind=kill]").last();
  const tip = page.locator(".round-player-tip");
  await mark.focus();
  await expect(tip).toBeVisible();
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(mark).toBeFocused();
    await expect.poll(async () => {
      const player = (await page.locator(".round-player").boundingBox())!;
      const box = (await tip.boundingBox())!;
      const kill = (await mark.boundingBox())!;
      const centre = kill.x + kill.width / 2;
      return box.x >= player.x && box.x + box.width <= player.x + player.width
        && box.x <= centre && centre <= box.x + box.width;
    }).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("two wide names leave the kill time in view", async ({ page }) => {
    await page.route("**/games/*/rounds/1", async route => {
      const response = await route.fetch();
      const json = await response.json();
      const kill = json.events.find((event: { kind: string }) => event.kind === "kill");
      for (const player of [...json.players, ...json.roster]) {
        if (player.player_id === kill.killer_id) player.name = "W".repeat(16);
        if (player.player_id === kill.victim_id) player.name = "M".repeat(16);
      }
      await route.fulfill({ response, json });
    });
    await page.goto(game);
    await page.locator(".round-player-mark[data-kind=kill]").first().tap();
    const time = page.locator(".round-player-tip-time");
    await expect(time).toHaveText("1:18");
    await expect(time).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});
