import { expect, test } from "@playwright/test";
import { roundLoaded } from "./support/roundPlayer";
import { signIn } from "./support/session";
import { standInSharing } from "./support/sharing";

/** Sharing on the coach's own service: the invite link opens on that computer only, and the owner is told. */
test("a link copied on the coach's own computer says it opens there only", async ({ context, page }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const service = await standInSharing(page, { sent: false, site: "http://localhost:5173" });
  await signIn(page);
  await page.goto("/library/games/practice.1.ascent");
  await roundLoaded(page);
  await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
  const pop = page.getByRole("dialog", { name: "Share" });
  await expect(pop.getByRole("textbox", { name: "Invite by email" })).toBeFocused();
  await page.keyboard.type("analyst@example.test");
  await page.keyboard.press("Enter");
  await expect(pop.getByRole("status")).toHaveText("Invite link copied. It opens on this computer only");
  // The coach's own service has the work on disk, so none comes along.
  expect(service.called("POST", "/rooms")[0].body).toEqual({ game_id: "practice.1.ascent", evaluation: null, drawings: null });
});
