import { expect, type Page } from "@playwright/test";

/**
 * Opens Add a game on its file-or-folder form. While the team list loads, the page offers "Import a file or folder";
 * once the list is in, a collection with no teams opens the form by itself and the button goes away. So the choice is
 * made from the service's team list, not from what happens to be on screen: a click could otherwise wait for a button
 * that has just gone.
 */
export async function openImport(page: Page) {
  const { teams } = await (await page.request.get("/api/teams?source=local")).json() as { teams: unknown[] };
  await page.goto("/library/add");
  const field = page.getByLabel("Game file or folder");
  // With teams the button stays once the list is in; without, the form opens by itself.
  if (teams.length) await page.getByRole("button", { name: "Import a file or folder" }).click();
  await expect(field).toBeVisible();
  return field;
}
