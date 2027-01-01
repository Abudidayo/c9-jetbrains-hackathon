import { expect, test } from "@playwright/test";

/**
 * The invented sample is marked invented (AGENTS.md hard rule; Junie category "Invented sample not labelled as
 * invented", PRs #24, #28, #31, #46): by the service on every game, and by About on every page. See docs/TESTING.md,
 * "Invented label".
 */
test("the service marks every sample game invented", async ({ request }) => {
  const list = await (await request.get("/api/games")).json();
  expect(list.games.length).toBeGreaterThan(0);
  for (const game of list.games) expect(game.source, `game ${game.id}`).toBe("invented");
  const library = await (await request.post("/api/library/games", { data: { source: "invented" } })).json();
  expect(library.games.length).toBeGreaterThan(0);
  for (const { game } of library.games) expect(game.source, `Library game ${game.id}`).toBe("invented");
  const detail = await (await request.get(`/api/games/${encodeURIComponent(list.games[0].id)}`)).json();
  expect(detail.game.source).toBe("invented");
});

const riot =
  "Team Scouter was created under Riot Games' \"Legal Jibber Jabber\" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.";

// The pages carry no sample notes (D-065): About in the header says the games are invented, on every page and width.
for (const [width, height] of [[1440, 900], [1280, 720], [390, 800]]) {
  test(`About says the games are invented on every page at ${width}px, the Riot notice in full`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const path of ["/library", "/my-team", "/library/games/practice.1.ascent"]) {
      await page.goto(path);
      await expect(page.getByRole("main")).not.toContainText(/Invented game|Sample data/);
      await expect(page.getByRole("contentinfo")).toHaveCount(0);
      const about = page.getByRole("banner").getByRole("button", { name: "About" });
      await about.click();
      const dialog = page.getByRole("dialog", { name: "About Team Scouter" });
      await expect(dialog).toContainText("These are sample games. The players and results are invented.");
      await expect(dialog).toContainText("Changes you make here are temporary.");
      await expect(dialog.getByText(riot, { exact: true })).toBeVisible();
      // The whole box is on screen, even on a phone.
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(about).toBeFocused();
    }
  });
}
