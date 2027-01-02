import { expect, test } from "@playwright/test";
import { roundLoaded } from "./support/roundPlayer";
import { coach as judge } from "./support/session";
import { sweep } from "./support/sweep";
import { assistant, signInWith } from "./support/together";

/** Someone else who may ask, so the two checks can run side by side: each person gets one answer at a time. */
const analyst = { email: "analyst@example.test", password: judge.password };

/**
 * A judge asks little homie on the hosted sample site. `hosted_service.py` stands in for Auth0 and plays back a
 * model's replies; the sign-in, the counting, the checks and the answer are the service's own.
 */
test("a judge signs in where the question is and gets its answer", async ({ page }) => {
  // Keeps a picture of the screen for the person checking it, when ASK_SCREENSHOTS names a folder.
  const picture = async (name: string) => {
    const folder = process.env.ASK_SCREENSHOTS;
    if (folder) await page.screenshot({ path: `${folder}/${name}.png`, animations: "disabled" });
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/library/games/showmatch.1.ascent");
  await roundLoaded(page);
  await page.getByRole("button", { name: "Ask little homie" }).click();
  const panel = page.getByRole("complementary", { name: "Ask little homie" });
  await panel.getByRole("textbox", { name: "Ask a question" }).fill("Who won more fights between Kite and Juno in this game?");
  await page.keyboard.press("Enter");

  await expect(panel.getByLabel("Email")).toBeFocused();
  await sweep(page, "Ask, signing in", async () => {});
  // A short window, where the message leaves the form longer than its place.
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.keyboard.type(judge.email);
  await page.keyboard.press("Tab");
  await page.keyboard.type("not the password");
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.getByLabel("Email")).toHaveValue(judge.email);
  await expect(panel.getByRole("button", { name: "Sign in" })).toBeInViewport({ ratio: 0.99 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await picture("hosted-1-sign-in");

  await expect(panel.getByLabel("Password")).toBeFocused();
  await page.keyboard.type(judge.password);
  await page.keyboard.press("Enter");
  await expect(panel.getByText("Juno won 5 of 6 fights against Kite over 22 rounds.")).toBeVisible();
  await expect(panel.getByLabel("Email")).toHaveCount(0);
  await picture("hosted-2-answer");
});

test("the next person in the same tab doesn't see what was asked before them", async ({ page }) => {
  const question = "Who won more fights between Kite and Juno in this game?";
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/library/games/showmatch.1.ascent");
  await roundLoaded(page);
  await page.getByRole("button", { name: "Ask little homie" }).click();
  const panel = page.getByRole("complementary", { name: "Ask little homie" });
  await panel.getByRole("textbox", { name: "Ask a question" }).fill(question);
  await page.keyboard.press("Enter");
  await panel.getByLabel("Email").fill(analyst.email);
  await panel.getByLabel("Password").fill(analyst.password);
  await page.keyboard.press("Enter");
  const answer = panel.getByText("Juno won 5 of 6 fights against Kite over 22 rounds.");
  await expect(answer).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await expect(panel.getByText(question)).toHaveCount(0);
  await expect(answer).toHaveCount(0);

  await page.getByRole("banner").getByRole("button", { name: "Share" }).click();
  await signInWith(assistant, page);
  await expect(page.getByRole("dialog", { name: "Share" })).toBeVisible();
  await page.keyboard.press("Escape");
  if (!await panel.isVisible()) await page.getByRole("button", { name: "Ask little homie" }).click();
  await expect(panel.getByRole("textbox", { name: "Ask a question" })).toBeEditable();
  await expect(panel.getByText(question)).toHaveCount(0);
  await expect(answer).toHaveCount(0);
});
