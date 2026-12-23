import { expect, test } from "@playwright/test";

/**
 * The invented sample is marked invented wherever it appears (AGENTS.md hard rule; Junie category "Invented sample not
 * labelled as invented", PRs #24, #28, #31, #46). See docs/TESTING.md, "Invented label".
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

test("the Library card, My team card, review header and site header say invented", async ({ page }) => {
  await page.goto("/library");
  const card = page.getByRole("list", { name: "Games" }).getByRole("link").first();
  await expect(card).toContainText("Invented game");
  await expect(page.getByText("Sample data, invented results")).toBeVisible();

  await page.goto("/my-team");
  await expect(page.getByRole("region", { name: "Games" }).getByRole("link").first()).toContainText("Invented game");

  await page.goto("/library/games/practice.1.ascent");
  await expect(page.locator(".review-match").getByText("Invented game")).toBeVisible();
  // The review header moves into the top bar on wide screens and back into the page on phones: both carry the label.
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator(".review-match").getByText("Invented game")).toBeVisible();
});
