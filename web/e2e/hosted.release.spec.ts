import { expect, test } from "@playwright/test";

const game = "/library/games/showmatch.1.ascent";
const entry = "**/src/main.tsx*";

test("a page whose app file is gone loads once more by itself", async ({ page }) => {
  // What the site sends for a file of an older release: the page itself.
  await page.route(entry, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }), { times: 1 });
  await page.goto(game);
  await expect(page.getByRole("tab", { name: "Replay", exact: true })).toBeVisible();
});

test("a page whose app file stays away says so and can be tried again", async ({ page }) => {
  await page.route(entry, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto(game);
  await expect(page.getByRole("alert")).toContainText("Team Scouter couldn't load.");
  await page.unroute(entry);
  await page.getByRole("link", { name: "Try again" }).click();
  await expect(page.getByRole("tab", { name: "Replay", exact: true })).toBeVisible();
});
