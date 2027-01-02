import { expect, test, type Page } from "@playwright/test";
import { roundLoaded } from "./support/roundPlayer";
import { bubble, person, sharer, signInWith } from "./support/together";

// Invited to one game only (e2e/local_service.py). No other check shares a game with them.
const scout = { email: "scout@example.test", password: sharer.password };
// Sentinels on Ascent, in a game no other check opens. The owner adds Sentinels' other games on Ascent, which the scout
// is not in.
const shared = "ex2-paper-1.1.ascent";
const notShared = "ex2-thieves.1.ascent";

const gamesButton = (page: Page) => page.getByRole("group", { name: "Games" }).locator(".heat-games-button");
const picker = (page: Page) => page.getByRole("dialog", { name: /^Games in the heat map/ });
/** Pictures along the way, when a folder is named. */
const shot = async (page: Page, name: string) => {
  if (process.env.E2E_TOGETHER_SHOTS) await page.screenshot({ path: `${process.env.E2E_TOGETHER_SHOTS}/${name}.png` });
};

/** What someone invited reaches on the coach's computer (docs/LIVE_SHARING.md): only the games shared with them. */
test("a guest keeps a working Heatmap and Library of the games shared with them", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const [owner, guest] = [await person(browser, baseURL!), await person(browser, baseURL!)];
  const faults: string[] = [];
  for (const page of [owner, guest]) page.on("pageerror", (error) => faults.push(error.message));
  const refused: string[] = [];
  guest.on("response", (response) => { if (response.status() === 403) refused.push(response.url()); });

  await owner.goto("/sign-in");
  await signInWith(sharer, owner);
  await expect(owner).not.toHaveURL(/sign-in/);
  await owner.goto(`/library/games/${shared}`);
  await roundLoaded(owner);
  await owner.getByRole("banner").getByRole("button", { name: "Share" }).click();
  const pop = owner.getByRole("dialog", { name: "Share" });
  await expect(pop.getByRole("textbox", { name: "Invite by email" })).toBeFocused();
  await owner.keyboard.type(scout.email);
  await owner.keyboard.press("Enter");
  await expect(pop.getByRole("status")).toContainText("Invite link copied");
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  await owner.keyboard.press("Escape");

  await guest.goto(link);
  await signInWith(scout, guest);
  await roundLoaded(guest);
  const inGame = guest.url();

  // The lineups of the games shared with them load, so Select games works as for the owner.
  await guest.getByRole("tab", { name: "Heatmap" }).click();
  await guest.getByRole("group", { name: "Team" }).getByRole("button", { name: "Sentinels" }).click();
  await gamesButton(guest).click();
  await expect(picker(guest).locator(".heat-game[data-current] .heat-game-agents [role=img]")).toHaveCount(5);
  await expect(picker(guest)).not.toContainText("Could not load the lineups");
  await expect(picker(guest)).not.toContainText("Lineup unavailable");
  await expect(picker(guest).locator(".heat-game")).toHaveCount(1);
  await shot(guest, "guest-games-picker");
  await picker(guest).getByRole("button", { name: "Done" }).click();

  // Following the owner, who adds games the guest isn't in: the guest's Heatmap stays of the games they can open, and
  // says what it was counted over.
  await guest.getByRole("tab", { name: "Replay" }).click();
  await bubble(guest, "Practice Owner").click();
  await expect(guest.locator(".live-frame")).toBeVisible();
  await owner.getByRole("tab", { name: "Heatmap" }).click();
  await owner.getByRole("group", { name: "Team" }).getByRole("button", { name: "Sentinels" }).click();
  await gamesButton(owner).click();
  await picker(owner).getByRole("button", { name: "All on Ascent" }).click();
  await picker(owner).getByRole("button", { name: "Done" }).click();
  await expect(gamesButton(owner)).toHaveText(/^[2-9] games$/);
  await expect(owner.locator(".heat-key")).toContainText("these games");

  await expect(guest.getByRole("tab", { name: "Heatmap" })).toHaveAttribute("aria-selected", "true");
  await expect(guest.locator(".heat-key")).not.toContainText("these games");
  await expect(gamesButton(guest)).toHaveText("Select games");
  await expect(guest.getByText("Heat map didn't load")).toHaveCount(0);
  await shot(guest, "guest-follows");
  await expect(guest.locator(".live-frame")).toBeVisible();
  // The owner changes the side: the guest still follows.
  await owner.getByRole("group", { name: "Side" }).getByRole("button", { name: "Attack" }).click();
  await expect(guest.getByRole("group", { name: "Side" }).getByRole("button", { name: "Attack" })).toHaveAttribute("aria-pressed", "true");
  await expect(guest.locator(".live-frame")).toBeVisible();
  await expect(guest.getByText("Heat map didn't load")).toHaveCount(0);

  // A game not shared with them, opened by its address: a way to their Library, not a Try again that can't work.
  await guest.goto(`/library/games/${notShared}`);
  await expect(guest.getByRole("alert")).toHaveText("You can only open the games shared with you.");
  await expect(guest.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await shot(guest, "guest-game-not-shared");
  await guest.getByRole("link", { name: "Go to Library" }).click();
  await expect(guest).toHaveURL(/\/library$/);
  await expect(guest.getByRole("heading", { name: "Library", level: 1 })).toBeVisible();
  await guest.goto(inGame);
  await roundLoaded(guest);

  // Only the game the address named was refused.
  expect(refused.filter((url) => !url.includes(`/games/${notShared}`))).toEqual([]);
  expect(faults).toEqual([]);
});
