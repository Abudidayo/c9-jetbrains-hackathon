import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { localRoot } from "../playwright.config";
import { signIn } from "./support/session";

/**
 * The invented sample stays invented when it comes from another path: the local service's collection is a copy of
 * `service/sample` in a temporary folder (`local_service.py`). See docs/TESTING.md, "Invented label".
 */
const copy = join(localRoot, "collection");
const original = fileURLToPath(new URL("../../service/sample", import.meta.url));
const refusal = "These are the invented sample games that come with Team Scouter, so they can't be added to your Library.";

test.beforeEach(async ({ page }) => signIn(page));

test("a copy of the sample at another path is still marked invented by the service", async ({ page }) => {
  const list = await (await page.request.get("/api/games")).json();
  const sample = list.games.find((game: { id: string }) => game.id === "practice.1.ascent");
  expect(sample?.source).toBe("invented");
  // The coach's own Library (local games) never lists it as one of theirs.
  const library = await (await page.request.post("/api/library/games", { data: { source: "local" } })).json();
  expect(library.games.map(({ game }: { game: { id: string } }) => game.id)).not.toContain("practice.1.ascent");
  await page.goto("/library");
  await expect(page.getByText("1 game couldn't be read")).toBeVisible();
  await expect(page.locator(".game-card")).toHaveCount(0);
});

for (const [where, path] of [
  ["the sample's own folder", original],
  ["a copy of the sample in another folder", copy],
  ["the copy's game file", join(copy, "val/practice.json")],
] as const) {
  test(`Add a game refuses ${where}, saying it is the invented sample`, async ({ page }) => {
    await page.goto("/library/add");
    await page.waitForLoadState("networkidle");
    const importButton = page.getByRole("button", { name: "Import a file or folder" });
    if (await importButton.isVisible()) await importButton.click();
    await page.getByLabel("Game file or folder").fill(path);
    await page.getByRole("button", { name: "Find games" }).click();
    await expect(page.locator("#game-path-error")).toHaveText(refusal);
    const check = await (await page.request.post("/api/library/check", { data: { path } })).json();
    expect(check).toMatchObject({ readable: false, game: null, choices: [], message: refusal });
  });
}
