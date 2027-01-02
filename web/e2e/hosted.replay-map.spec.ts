import { expect, test, type Page } from "@playwright/test";
import { expectRound, openSettings, roundLoaded } from "./support/roundPlayer";

const game = "/library/games/showmatch.1.ascent";

function namesAndFaces(page: Page) {
  return page.locator(".map-board").evaluate(board => {
    const bounds = (selector: string) => [...board.querySelectorAll(selector)].map(element => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return { left, right, top, bottom };
    });
    return { faces: bounds(".map-player"), names: bounds(".map-names text") };
  });
}

test("names at spawn stay off other names and faces, and faces stay in place", async ({ page }) => {
  await page.goto(`${game}?round=7&seconds=15`);
  await roundLoaded(page);
  // The faces are drawn once the round's events are in.
  await expect(page.locator(".map-player")).toHaveCount(10);
  const before = await namesAndFaces(page);
  const settings = await openSettings(page);
  await settings.getByRole("switch", { name: "Player names" }).click();
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const after = await namesAndFaces(page);
  expect(after.faces).toEqual(before.faces);
  expect(after.names).toHaveLength(10);
  for (const [index, label] of after.names.entries()) {
    for (const other of [...after.faces, ...after.names.slice(0, index)]) {
      expect(label.left >= other.right || label.right <= other.left || label.top >= other.bottom || label.bottom <= other.top)
        .toBe(true);
    }
  }
});

test("the keyboard stays on a player's face when the next round comes in", async ({ page }) => {
  await page.goto(`${game}?round=7&seconds=15`);
  await roundLoaded(page);
  const face = page.getByRole("button", { name: /^Kite, / }).and(page.locator(".map-player:not([inert])"));
  await face.focus();
  // The next round takes a moment, and the faces go while it loads.
  let answer!: () => void;
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route((url) => url.pathname.endsWith("/rounds/8"), async (route) => { await held; await route.continue(); });
  await page.keyboard.press("]");
  await expectRound(page, 8);
  await expect(face).toHaveCount(0);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  answer();
  await expect(face).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText("Kite");
});

test("a round opens with every player at their own recorded place", async ({ page }) => {
  // The review opens as the barriers drop. Both teams are still at their spawns, each player at a place of their own.
  await page.goto(game);
  await roundLoaded(page);
  await expect(page.locator(".map-player")).toHaveCount(10);
  const { faces } = await namesAndFaces(page);
  for (const [index, a] of faces.entries()) {
    for (const b of faces.slice(0, index)) {
      expect(Math.hypot(a.left - b.left, a.top - b.top)).toBeGreaterThan((a.right - a.left) / 2);
    }
  }
});

test("a player using an ability stands where they used it", async ({ page }) => {
  // Kite has been in this place since 0:38 and throws from it at 1:29, so Smooth must not have moved him on yet.
  await page.goto(`${game}?round=10&seconds=89`);
  await roundLoaded(page);
  const face = (await page.locator(".map-player[aria-label^='Kite,']").boundingBox())!;
  const mark = (await page.locator(".recent-casts [role=img][aria-label*='Paint Shells'] circle").first().boundingBox())!;
  const away = Math.hypot(face.x + face.width / 2 - mark.x - mark.width / 2, face.y + face.height / 2 - mark.y - mark.height / 2);
  // A crowded face moves aside by less than its own width.
  expect(away).toBeLessThan(face.width);
});

test("an unknown round address falls back to the same title, map and roster as the first round", async ({ page }) => {
  await page.goto(`${game}?round=999&seconds=47`);
  await expectRound(page, 1);
  await expect(page).toHaveTitle("Cloud9 vs Sentinels - Ascent | Team Scouter");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Cloud9");
  await expect(page.locator(".map-player")).toHaveCount(10);
  const roster = page.getByRole("complementary", { name: "Round details" });
  await expect(roster).toContainText("Quill");
  await expect(roster).not.toContainText("Players not recorded");
});
