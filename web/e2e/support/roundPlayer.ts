import { expect, type Page } from "@playwright/test";

/** The round player's round button: "Round 7 of 19, pick a round". It opens the list of every round. */
export const roundButton = (page: Page) => page.getByRole("button", { name: /pick a round$/ });

/** Waits for the round's events, which put their marks on the round player's timeline. */
export async function roundLoaded(page: Page) {
  await expect(page.getByRole("group", { name: "What happened" })).toBeVisible();
}

/** The round shown, as the round button names it. */
export async function expectRound(page: Page, number: number) {
  await expect(roundButton(page)).toHaveAccessibleName(new RegExp(`^Round ${number} of \\d+, pick a round$`));
}

/** Opens the pop-up of every round, unless it is open. */
export async function openRounds(page: Page) {
  const button = roundButton(page);
  if (await button.getAttribute("aria-expanded") !== "true") await button.click();
  const rounds = page.getByRole("dialog", { name: "Rounds" });
  await expect(rounds).toBeVisible();
  return rounds;
}

/** A round's chip in the pop-up, by its number. */
export async function roundChip(page: Page, number: number) {
  return (await openRounds(page)).locator(".review-round").filter({ hasText: new RegExp(`^${number}$`) }).first();
}

/** Picks a round in the pop-up, as a coach does with the pointer. The pop-up closes. */
export async function pickRound(page: Page, number: number) {
  await (await openRounds(page)).getByRole("radio", { name: new RegExp(`^Round ${number},`) }).click();
  await expectRound(page, number);
}

/** Opens the gear's settings pop-up on the round player. */
export async function openSettings(page: Page) {
  const gear = page.getByRole("button", { name: "Settings", exact: true });
  if (await gear.getAttribute("aria-expanded") !== "true") await gear.click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  return settings;
}

/** The drawing rail beside the map. */
export const drawingTools = (page: Page) => page.getByRole("toolbar", { name: "Drawing tools" });

/** Chooses a marker through the rail's Marker pop-up. */
export async function chooseMarker(page: Page, name: string) {
  await drawingTools(page).getByRole("button", { name: "Marker" }).click();
  await page.getByRole("group", { name: "Markers" }).getByRole("button", { name }).click();
}
