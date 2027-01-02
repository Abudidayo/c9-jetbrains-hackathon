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

test("an unknown round address falls back to the same title, map and roster as the first round", async ({ page }) => {
  await page.goto(`${game}?round=999&seconds=47`);
  await expectRound(page, 1);
  await expect(page).toHaveTitle("Game review | Team Scouter");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Cloud9");
  await expect(page.locator(".map-player")).toHaveCount(10);
  const roster = page.getByRole("complementary", { name: "Round details" });
  await expect(roster).toContainText("Quill");
  await expect(roster).not.toContainText("Players not recorded");
});
