import { expect, test, type Page } from "@playwright/test";

/**
 * One game card on My team and in the Library, and the whole card taken over by "Locked in" once its evaluation is
 * done (Abudi, 2027-01-01). The hosted sample keeps the coach's work in the tab, so the pages are moved between by
 * their links, never reloaded.
 */
const lockedGame = "practice.1.ascent";

async function lockIn(page: Page) {
  await page.goto(`/library/games/${lockedGame}`);
  await page.getByRole("tab", { name: "Evaluation" }).click();
  await page.getByRole("group", { name: "Add to the evaluation" }).getByRole("button", { name: "Text", exact: true }).click();
  await page.keyboard.type("They hold A early.");
  await page.getByRole("button", { name: "Lock in" }).click();
  await expect(page.getByRole("button", { name: "Edit" })).toBeVisible();
}

// The cards of one page, so a card of the page being left is never taken for one of the next.
const where = { Library: ".library-page", "My team": ".my-team-games" } as const;
const cards = (page: Page, on: keyof typeof where) => page.locator(`${where[on]} a.game-card`);
const card = (page: Page, on: keyof typeof where, locked: boolean) =>
  cards(page, on).and(page.locator(locked ? "[data-locked]" : ":not([data-locked])"));

for (const [width, height] of [[1440, 900], [1280, 720], [1000, 800], [390, 800]]) {
  test(`Locked in takes the whole card on both pages at ${width}px, and the card still opens the game`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await lockIn(page);
    for (const link of ["Library", "My team"] as const) {
      await page.getByRole("banner").getByRole("link", { name: link }).click();
      await expect(page).toHaveURL(link === "Library" ? /\/library$/ : /\/my-team$/);
      await expect(cards(page, link)).toHaveCount(2);
      const locked = card(page, link, true);
      await expect(locked).toHaveAttribute("href", `/library/games/${lockedGame}`);
      await expect(locked).toHaveAccessibleName(/Locked in/);
      await expect(card(page, link, false)).not.toContainText(/Locked in|Not started|Invented game/);
      await expect(page.locator(".game-score-label, .game-stage")).toHaveCount(0);

      // Big VALORANT red capitals, across the card and inside it.
      const word = locked.locator(".game-locked-word");
      await expect(word).toHaveCSS("color", "rgb(255, 70, 85)");
      await expect(word).toHaveCSS("font-family", /Barlow Condensed/);
      await expect(word).toHaveCSS("font-weight", "800");
      await expect(word).toHaveCSS("text-transform", "uppercase");
      // Once the cards have come in and the word has dropped into place, the dark covers the whole card and the word
      // spans most of it, inside it. All three are measured in one go, as the cards move while they come in.
      const placed = () => locked.evaluate((element) => {
        const [box, dark, text] = [element, element.querySelector(".game-locked")!, element.querySelector(".game-locked-word")!]
          .map((part) => part.getBoundingClientRect());
        return dark.x === box.x && dark.y === box.y && dark.width === box.width && dark.height === box.height
          && text.width > box.width * .6 && text.left >= box.left && text.right <= box.right;
      }).catch(() => false);
      await expect.poll(placed).toBe(true);

      // The map and the score still read through the dark.
      await expect(locked.locator(".game-map-name")).toBeVisible();
      await expect(locked.locator(".game-score-value")).toHaveText("1-1");

      // Pointing at the card lifts the dark a little.
      const dark = () => locked.locator(".game-locked").evaluate((element) => getComputedStyle(element).backgroundImage);
      const resting = await dark();
      // Something above still coming in can move the card from under the pointer, so point again until it takes.
      await expect(async () => {
        await locked.hover();
        await expect.poll(dark, { timeout: 1_000 }).not.toBe(resting);
      }).toPass({ timeout: 10_000 });
      await page.mouse.move(0, 0);
    }
    await card(page, "My team", true).click();
    await expect(page).toHaveURL(new RegExp(`/library/games/${lockedGame.replace(".", "\\.")}`));
  });
}

test("Locked in stays still for a coach who turns motion off", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await lockIn(page);
  await page.getByRole("banner").getByRole("link", { name: "Library" }).click();
  await expect(page).toHaveURL(/\/library$/);
  const word = card(page, "Library", true).locator(".game-locked-word");
  await expect(word).toBeVisible();
  expect(await word.evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
});

test("the Library and My team show the same card for the same game, read from the coach's side", async ({ page }) => {
  await page.goto("/library");
  const faces = async () => page.locator("a.game-card").evaluateAll((cards) => Object.fromEntries(cards.map((one) => [
    one.getAttribute("href"), one.querySelector(".game-body")?.textContent,
  ])));
  await expect(page.locator("a.game-card").first()).toBeVisible();
  const library = await faces();
  await page.getByRole("banner").getByRole("link", { name: "My team" }).click();
  await expect(page.getByRole("region", { name: "Games" }).locator("a.game-card")).toHaveCount(Object.keys(library).length);
  expect(await faces()).toEqual(library);
  for (const face of Object.values(library)) expect(face).toMatch(/^vs/);
});
