import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./support/session";
import { sweep } from "./support/sweep";

/**
 * Little homie's answers in the review, on the invented full match. `local_service.py` plays back a stand-in model's
 * replies; the counting, the checks and the answers are the service's own.
 */
const game = "showmatch.1.ascent";
const siteQuestion = "Sentinels hold B like this. How do we get onto the site?";
const orderQuestion = "Did they use ZERO/point before Recon Bolt on defense?";
const gunQuestion = "Which Cloud9 players got kills with the Vandal in this game?";
const landingQuestion = "Where did Killjoy's Turret land?";

// The service answers one question at a time, so these don't run beside each other.
test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.request.delete(`/api/work/games/${game}`);
  await page.goto(`/library/games/${game}`);
  await expect(page.getByRole("list", { name: "Events in this round" })).toBeVisible();
});

const panel = (page: Page) => page.getByRole("complementary", { name: "Ask little homie" });
const chosenRound = (page: Page, number: number) =>
  expect(page.getByRole("region", { name: "Round selection" }).getByRole("radio", { name: new RegExp(`^Round ${number}, `) }))
    .toBeChecked();

/** Keeps a picture of the screen for the person checking it, when ASK_SCREENSHOTS names a folder. */
async function picture(page: Page, name: string) {
  const folder = process.env.ASK_SCREENSHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png`, animations: "disabled" });
}

async function ask(page: Page, question: string) {
  if (!await panel(page).isVisible()) await page.getByRole("button", { name: "Ask little homie" }).click();
  await panel(page).getByRole("textbox", { name: "Ask a question" }).fill(question);
  await panel(page).getByRole("button", { name: "Ask", exact: true }).click();
}

/** Highlights the area around B Site with the pencil and asks about it from the box beside it. */
async function askAboutBSite(page: Page) {
  // The map moves a little until the round's players are on it.
  await expect(page.locator(".review-map .map-player").first()).toBeVisible();
  const spot = (await page.locator(".review-map .map-areas text", { hasText: /^B Site$/ }).boundingBox())!;
  const middle = { x: spot.x + spot.width / 2, y: spot.y + spot.height / 2 };
  await page.getByRole("button", { name: "Highlight something to ask about" }).click();
  await expect(page.locator(".ask-opener .little-homie")).toHaveAttribute("data-state", "listening");
  await page.mouse.move(middle.x - 50, middle.y - 50);
  await page.mouse.down();
  await page.mouse.move(middle.x + 50, middle.y + 50, { steps: 5 });
  await page.mouse.up();
  const box = page.getByRole("dialog", { name: "Ask about B Site" });
  await box.getByRole("textbox", { name: "Your question" }).fill(siteQuestion);
  await box.getByRole("button", { name: "Send" }).click();
  await expect(panel(page).getByRole("heading", { name: "Options to try" })).toBeVisible();
}

test("answers a question about a highlighted site with facts, rounds and options", async ({ page }) => {
  const sent = page.waitForRequest((request) => request.url().endsWith(`/games/${game}/ask`));
  await askAboutBSite(page);
  expect((await sent).postDataJSON()).toMatchObject({
    question: siteQuestion, team_id: "blue", highlighted: ["B Site"], view: { kind: "replay_map", drawings: [] },
  });
  const ask = panel(page);
  await expect(ask).toHaveAttribute("data-state", "done");
  await expect(ask.getByText("Sentinels were recorded in B Site before the plant in 12 of 12 defense rounds.")).toBeVisible();
  await expect(ask.locator(".ask-crop [data-homie-marks]")).toHaveCount(2);
  await expect(ask.getByText("Options, not predictions. Based on 12 rounds in this game: Sentinels on defense.")).toBeAttached();
  await expect(ask.getByRole("button", { name: /Show on map/ })).toHaveCount(0);
  await picture(page, "1-facts");
  await ask.getByText("Options, not predictions.").scrollIntoViewIfNeeded();
  await picture(page, "2-options");

  // A tick opens its round in Replay at the recorded moment, with the answer still there.
  await page.getByRole("tab", { name: "Stats" }).click();
  await ask.getByRole("button", { name: "Round 4: yes" }).first().click();
  await expect(page.getByRole("tab", { name: "Replay" })).toHaveAttribute("aria-selected", "true");
  await chosenRound(page, 4);
  await expect(page.getByRole("slider")).toHaveValue("39");
  await expect(page.locator(".review-map .map-player").first()).toBeVisible();
  await picture(page, "3-tick-opens-replay");

  // The link opens the panel the count came from, with its filters.
  await ask.getByRole("button", { name: "Open in Utility" }).click();
  await expect(ask).toBeHidden();
  await expect(page.getByRole("tab", { name: "Utility" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("group", { name: "Side" }).getByRole("button", { name: "Defense" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".utility-panel").getByText("Turret").first()).toBeVisible();
  await picture(page, "4-link-opens-utility");
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await ask.getByRole("button", { name: "Open in Heatmap" }).click();
  await expect(page.getByRole("tab", { name: "Heatmap" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("complementary", { name: "Heatmap filters" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Heatmap filters" })
    .getByRole("button", { name: "Juno, 136 moments over 12 rounds" })).toBeVisible();
  await picture(page, "5-link-opens-heatmap");

  // The answer stays in the tab only. After a reload the question is there and can be asked again.
  await page.reload();
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await expect(ask.getByText("The answer to this question isn't kept.")).toBeVisible();
  await picture(page, "6-not-kept");
  await ask.getByRole("button", { name: "Ask again" }).click();
  await expect(ask.getByRole("heading", { name: "Options to try" })).toBeVisible();
});

test("answers an ability order and gun kills in the chat alone", async ({ page }) => {
  await ask(page, orderQuestion);
  await expect(panel(page).getByText(/Sentinels used KAY\/O's ZERO\/point, then Sova's Recon Bolt/)).toBeVisible();
  await expect(panel(page)).toHaveAttribute("data-state", "unsure");
  await expect(panel(page).locator(".ask-crop")).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: /^Open in/ })).toHaveCount(0);
  await picture(page, "7-ability-order");
  await panel(page).getByRole("button", { name: "Round 9: yes" }).click();
  await chosenRound(page, 9);

  await ask(page, gunQuestion);
  await expect(panel(page).getByText("Quill got a kill with a Vandal in 8 of 22 rounds.")).toBeVisible();
  await expect(panel(page).getByText("Counted over 22 rounds: Cloud9.")).toHaveCount(1);
  await picture(page, "8-gun-kills");
});

test("says what isn't in the data and offers a question it can answer", async ({ page }) => {
  await ask(page, landingQuestion);
  await expect(panel(page).getByText("This isn't in the data. Not recorded: Where an ability landed.")).toBeVisible();
  await expect(panel(page)).toHaveAttribute("data-state", "unsure");
  await expect(panel(page).getByRole("button", { name: "Where did Sentinels stand when they used their abilities?" })).toBeEnabled();
  await picture(page, "9-not-in-data");
});

test("keeps an answer in its place at every width", async ({ page }) => {
  await askAboutBSite(page);
  await sweep(page, "Ask, facts and options", async () => {});
  // A count over every round of the match has the most ticks.
  await page.setViewportSize({ width: 1440, height: 900 });
  await panel(page).getByRole("button", { name: "New question" }).click();
  await ask(page, "Who won more fights between Kite and Juno in this game?");
  await expect(panel(page).getByText("Juno won 5 of 6 fights against Kite over 22 rounds.")).toBeVisible();
  await picture(page, "10-duel-22-rounds");
  await sweep(page, "Ask, a tick for every round", async () => {});
});
