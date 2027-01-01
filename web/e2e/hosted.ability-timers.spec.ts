import { expect, test, type Page } from "@playwright/test";
import { pickRound } from "./support/roundPlayer";

/**
 * Ability timers on Replay (D-061), on the invented full match and its invented patch: when a used charge comes back,
 * the least fuel left, kills still needed, and ultimate points of the points needed. Unknown fuel shows as unknown.
 */
const GAME = "/library/games/showmatch.1.ascent";

async function openRound(page: Page, number: number, seconds: number) {
  await page.goto(GAME);
  await pickRound(page, number);
  const slider = page.getByRole("slider", { name: "Time in round" });
  await expect(slider).toBeEnabled();
  await slider.fill(String(seconds));
}

// An ability's row is named by its words, which start with the ability's name.
const ability = (page: Page, player: string, name: string) =>
  page.getByRole("list", { name: `Abilities of ${player}` }).getByRole("listitem", { name: new RegExp(`^${name},`) });

test("Replay shows when abilities come back, fuel left and ultimate points", async ({ page }) => {
  await page.setViewportSize({ width: 1640, height: 1000 });
  // In the invented round 13 Omen uses both smokes, Viper turns on both of hers and Raze uses Paint Shells.
  await openRound(page, 13, 49);
  const cloud = ability(page, "Marlo", "Poison Cloud");
  await expect(cloud).toHaveAttribute("title", /At least about \d+% fuel left for Poison Cloud\. It shares its fuel with Toxic Screen\./);
  await expect(cloud.locator(".review-ability-fuel > span")).toBeVisible();
  // The ultimate's points stand in for its count, beside its icon.
  await expect(ability(page, "Marlo", "Viper's Pit").locator(".review-ability-icon + b")).toHaveText(/^\d+\/9$/);

  await openRound(page, 13, 85);
  const smoke = ability(page, "Wrenna", "Dark Cover");
  await expect(smoke.locator(".review-ability-note")).toHaveText(/^\d+s$/);
  await expect(smoke.locator(".review-ability-ring")).toBeVisible();
  await expect(smoke).toHaveAttribute("title", /until Dark Cover's 1st charge comes back\. A charge comes back 40s after it was used on patch 13\.04\./);
  await expect(ability(page, "Kite", "Paint Shells").locator(".review-ability-note")).toHaveText("2 more kills");
  // Once the fuel could have run out with no rule for it coming back, it is unknown, never empty.
  await expect(cloud.locator(".review-ability-fuel")).toHaveAttribute("data-unknown", "true");
  await expect(cloud).toHaveAttribute("title", /Fuel left for Poison Cloud isn't known\./);
});
