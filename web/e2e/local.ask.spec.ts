import { expect, test, type Page } from "@playwright/test";
import { expectRound, pickRound, roundLoaded } from "./support/roundPlayer";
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
// An answer counts many rounds, which takes a while on a busy machine.
const answerTime = { timeout: 30_000 };

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.request.delete(`/api/work/games/${game}`);
  await page.goto(`/library/games/${game}`);
  await roundLoaded(page);
});

const panel = (page: Page) => page.getByRole("complementary", { name: "Ask little homie" });
const chosenRound = expectRound;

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
async function askAboutBSite(page: Page, { question = siteQuestion, wait = true } = {}) {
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
  await box.getByRole("textbox", { name: "Your question" }).fill(question);
  await box.getByRole("button", { name: "Send" }).click();
  if (wait) await expect(panel(page).getByRole("heading", { name: "Options to try" })).toBeVisible(answerTime);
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
  await picture(page, "1-facts");
  await ask.getByText("Options, not predictions.").scrollIntoViewIfNeeded();
  await picture(page, "2-options");

  // A tick opens its round in Replay at the recorded moment, with the answer still there. Ask is a tab, so the Stats
  // tab takes its place until little homie opens it again.
  await page.getByRole("tab", { name: "Stats" }).click();
  await expect(ask).toBeHidden();
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await ask.getByRole("button", { name: "Round 4: yes" }).first().click();
  // The map goes to the round while the Ask tab stays chosen beside it.
  await expect(page.locator("#tab-Ask")).toHaveAttribute("aria-selected", "true");
  await expect(ask).toBeVisible();
  await expect(page.getByRole("region", { name: "Round player" })).toBeVisible();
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

test("marks each fact as it appears and draws an option as a plan, on its own layer", async ({ page }) => {
  const map = page.locator(".review-map");
  const marks = map.locator(".homie-layer [data-drawing]");
  const facts = panel(page).locator(".ask-fact");
  await askAboutBSite(page, { wait: false });
  // One little homie: out on the map under its name while it marks a fact, in the dock before and after.
  await expect(map.locator(".homie-out")).toContainText("little homie", answerTime);
  await expect(map.locator(".ask-opener .little-homie")).toBeHidden();
  expect(await facts.count()).toBeLessThan(2);
  await expect(panel(page).getByRole("heading", { name: "Options to try" })).toHaveCount(0);
  await picture(page, "11-marking");
  await expect(panel(page).getByRole("heading", { name: "Options to try" })).toBeVisible();
  await expect(map.locator(".homie-out")).toHaveCount(0);
  await expect(map.locator(".ask-opener .little-homie")).toBeVisible();
  await expect(marks).not.toHaveCount(0);

  // "Show on map" draws the plan in place of the facts' marks, and never touches the coach's drawings.
  await panel(page).getByRole("button", { name: /^Show on map/ }).first().click();
  await expect(map.locator('[data-homie-marks="plan"]')).toHaveCount(1);
  await expect(map.locator('[data-homie-marks="cast"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await picture(page, "12-plan");
  await page.getByRole("tab", { name: "Heatmap" }).click();
  await expect(map.locator('[data-homie-marks="plan"]')).toHaveCount(1);
  await page.getByRole("button", { name: "Clear little homie's drawing" }).click();
  await expect(marks).toHaveCount(0);

  // On a tablet the map is above Ask, so it comes back into sight with the plan on it.
  // The Heatmap tab closed Ask, so little homie opens it again.
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await panel(page).getByRole("button", { name: /^Show on map/ }).first().click();
  await expect(map.locator('[data-homie-marks="plan"]')).toBeInViewport({ ratio: 0.9 });
  // A round opened from another tab brings the whole of Replay's map back.
  await page.setViewportSize({ width: 700, height: 900 });
  await page.getByRole("tab", { name: "Stats" }).click();
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await panel(page).getByRole("button", { name: "Round 4: yes" }).first().click();
  await expect(page.getByRole("region", { name: "Round player" })).toBeVisible();
  await expect(map).toBeInViewport({ ratio: 0.99 });
});

test("gives a briefing card its title, and New question takes its marks off the map", async ({ page }) => {
  await ask(page, gunQuestion);
  await expect(panel(page).locator(".ask-fact").first()).toBeVisible(answerTime);
  await ask(page, "Give me a briefing on Sentinels");
  await expect(panel(page).getByRole("heading", { name: "Briefing on Sentinels - this game only" })).toBeVisible(answerTime);
  await expect(panel(page).locator(".ask-entry").last().locator(".ask-fact")).toHaveCount(5, answerTime);
  // A later answer is read from its question down too, and is there again when Ask is closed and opened.
  const fromTop = () => page.evaluate(() => [...document.querySelectorAll(".ask-question")].at(-1)!.getBoundingClientRect().top
    - document.querySelector(".ask-body")!.getBoundingClientRect().top);
  await expect.poll(fromTop).toBeLessThan(40);
  // Little homie by the map closes Ask, as it opened it.
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await expect.poll(fromTop).toBeLessThan(40);
  expect(await fromTop()).toBeGreaterThan(-5);
  // Where the map is above Ask, as on a small tablet, the whole panel scrolls instead of the conversation in it.
  await page.setViewportSize({ width: 700, height: 1000 });
  await ask(page, "Give me a briefing on Sentinels");
  await expect(panel(page).locator(".ask-entry")).toHaveCount(3);
  await expect(panel(page).locator(".ask-entry").last().locator(".ask-fact")).toHaveCount(5, answerTime);
  const inPanel = () => page.evaluate(() => [...document.querySelectorAll(".ask-question")].at(-1)!.getBoundingClientRect().top
    - document.querySelector(".ask-panel")!.getBoundingClientRect().top);
  await expect.poll(inPanel).toBeLessThan(40);
  expect(await inPanel()).toBeGreaterThan(-5);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Two of its facts are about B Site, which is named on the map once.
  await expect(page.locator(".homie-layer").getByText("B Site", { exact: true })).toHaveCount(1);
  await picture(page, "13-briefing");
  await panel(page).getByRole("button", { name: "New question" }).click();
  await expect(page.locator(".homie-layer [data-drawing]")).toHaveCount(0);
});

test("comes back from another game to the place in the answer, at every width", async ({ page }) => {
  // The invented match has no earlier game to count, so its last rounds are said to be from the other invented one.
  await page.route(`**/games/${game}/ask`, async (route) => {
    const response = await route.fetch();
    const answer = await response.json();
    for (const { ticks } of answer.claims) for (const tick of ticks.slice(-2)) tick.game_id = "practice.1.ascent";
    await route.fulfill({ response, json: answer });
  });
  await askAboutBSite(page);
  for (const [width, height] of [[1440, 900], [820, 1180], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const link = panel(page).getByRole("link", { name: /in another game$/ }).last();
    await link.scrollIntoViewIfNeeded();
    // Scrolled a little by hand, as a coach does.
    await link.hover();
    await page.mouse.wheel(0, 10);
    const name = (await link.getAttribute("aria-label"))!;
    await link.click();
    await page.getByRole("link", { name: /^Back to Cloud9 vs Sentinels/ }).click();
    await expect(page).toHaveURL(new RegExp(`/${game}`));
    await expect(panel(page).getByRole("link", { name }).last(), `${width} wide`).toBeInViewport();
  }

  // A closed Ask stays closed on the next visit, and keeps the place.
  await page.setViewportSize({ width: 1440, height: 900 });
  await ask(page, gunQuestion);
  await expect(panel(page).locator(".ask-entry").last().locator(".ask-fact").first()).toBeVisible(answerTime);
  // Little homie by the map closes Ask, as it opened it.
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await page.getByRole("link", { name: "Library" }).click();
  await expect(page.locator(".review-map")).toHaveCount(0);
  await page.goBack();
  await expect(page.locator(".review-map")).toBeVisible();
  await expect(panel(page)).toBeHidden();
  await page.getByRole("button", { name: "Ask little homie" }).click();
  await expect(panel(page).getByText(gunQuestion)).toBeInViewport();
});

test("names the player and the game another agent was played in", async ({ page }) => {
  await askAboutBSite(page, { question: "What can we use to get onto the site?" });
  await expect(panel(page).getByText(/^If we played another agent: Kite played Jett in Cloud9 vs /)).toBeVisible();
});

test("writes a snapshot's note the coach can edit, saves it only when told to, and marks it", async ({ page }) => {
  await page.getByRole("tab", { name: "Heatmap" }).click();
  await page.getByRole("button", { name: "Snapshot: Heatmap: Kite" }).click({ force: true });
  const box = page.getByRole("dialog");
  const note = box.getByRole("textbox", { name: "Note" });
  await note.fill("Mine.");
  await box.getByRole("button", { name: "Let little homie write it" }).click();
  await expect(note).toHaveValue(/^Mine\.\nKite was recorded in .+ in \d+ of \d+ defense rounds\./, answerTime);
  const saved = async () => (await page.request.get(`/api/work/games/${game}/evaluation`)).status();
  expect(await saved()).toBe(404);
  await note.press("ControlOrMeta+End");
  await note.pressSequentially(" Edited.");
  await picture(page, "14-note");
  await box.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(box).toBeHidden();
  await page.getByRole("tab", { name: "Evaluation" }).click();
  await expect(page.getByText("Written by little homie")).toBeVisible();
  await expect(page.getByText(/^Mine\.\s+Kite was recorded in .+ Edited\.$/)).toBeVisible();
  await picture(page, "15-evaluation");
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

/**
 * Questions that look beyond the open game, on the invented games of `service/tests/invented_library.py`: example 2 in
 * docs/research/assistant-harness.md. They stay in this file because the service answers one question at a time.
 */
test.describe("beyond the open game", () => {
  const openGame = "ex2-open.1.ascent";
  const ecoQuestion = "What does Sentinels usually do during eco rounds?";

  // Each answer reads several games, which takes a busy computer a while.
  test.describe.configure({ timeout: 180_000 });

  test.beforeEach(async ({ page }) => {
    await page.request.delete(`/api/work/games/${openGame}`);
    await page.goto(`/library/games/${openGame}`);
    await roundLoaded(page);
    // Before a round is picked, as the picked round's buys would cover the button.
    await page.getByRole("button", { name: "Ask little homie" }).click();
  });

  const games = (page: Page) => panel(page).getByRole("list", { name: "Looked at", exact: true }).getByRole("listitem");

  async function askWider(page: Page, question: string) {
    await ask(page, question);
    await expect(games(page)).not.toHaveCount(0, { timeout: 60_000 });
  }

  test("names each game it read, keeps them apart, and counts again without one", async ({ page }) => {
    await askWider(page, ecoQuestion);
    const answer = panel(page);
    await expect(games(page)).toHaveCount(5);
    await expect(games(page).first()).toHaveText(/^This game, 14 Nov\d+ rounds$/);
    await expect(answer.getByText("Not looked at: Sentinels on other maps")).toBeVisible({ timeout: 20_000 });
    await expect(answer.locator(".ask-fact").filter({ hasText: "in this game" })).toHaveCount(1);
    await expect(answer.locator(".ask-fact").filter({ hasText: "against Paper Rex" })).toHaveCount(1);
    // The place is marked once, not once for each opponent.
    await expect(page.locator(".homie-layer [data-homie-marks]").getByText("B Site", { exact: true })).toHaveCount(1);
    await answer.getByText("Not looked at: Sentinels on other maps").scrollIntoViewIfNeeded();
    await picture(page, "21-looked-at-end");
    await games(page).first().scrollIntoViewIfNeeded();
    await picture(page, "20-looked-at");

    await answer.getByRole("button", { name: "Leave out vs Paper Rex, 30 Oct" }).click();
    await expect(games(page)).toHaveCount(4, { timeout: 60_000 });
    await expect(answer.getByText("Not looked at: Games you removed")).toBeVisible({ timeout: 20_000 });
    await expect(answer.getByRole("link", { name: /vs Paper Rex, 30 Oct/ })).toHaveCount(0);

    await answer.getByRole("button", { name: "This game only" }).click();
    await expect(answer.getByRole("button", { name: "Include", exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(games(page)).toHaveCount(0);
    await expect(answer.getByText("This is one game only, so it can't say what a team usually does.")).toBeVisible();
    await picture(page, "22-this-game-only");
    await answer.getByRole("button", { name: "Include", exact: true }).click();
    await expect(games(page)).toHaveCount(4, { timeout: 60_000 });
  });

  test("opens a named game at the named round, and keeps this one where it was", async ({ page }) => {
    await pickRound(page, 3);
    await askWider(page, ecoQuestion);
    const named = panel(page).getByRole("list", { name: "Rounds counted, vs Paper Rex, 30 Oct" }).getByRole("link").first();
    await expect(named).toBeVisible({ timeout: 20_000 });
    const number = (await named.textContent())!.trim();
    await named.click();
    await expect(page).toHaveURL(new RegExp(`/library/games/ex2-paper-1\\.1\\.ascent\\?round=${number}\\b`));
    await expectRound(page, Number(number));
    await picture(page, "23-other-game");
    await page.getByRole("link", { name: /^Back to / }).click();
    await expectRound(page, 3);
    await expect(games(page)).toHaveCount(5);
  });

  test("keeps each team apart when it answers how teams play against a setup", async ({ page }) => {
    await pickRound(page, 5);
    await askWider(page, "How do teams get onto B against this?");
    const facts = panel(page).locator(".ask-fact-text");
    await expect(panel(page).getByText(/^A round counts as like round 5 when its defense used /)).toBeVisible({ timeout: 60_000 });
    const texts = await facts.allTextContents();
    expect(texts.length).toBeGreaterThan(1);
    for (const text of texts) expect(text).toMatch(/^(100 Thieves|Paper Rex|Cloud9) used .+ in \d+ of \d+ attack rounds/);
    await games(page).first().scrollIntoViewIfNeeded();
    await picture(page, "24-against-a-setup");
  });

  test("keeps the games in their place at every width", async ({ page }) => {
    await askWider(page, ecoQuestion);
    await sweep(page, "Ask, looked at other games", async () => {});
  });
});
