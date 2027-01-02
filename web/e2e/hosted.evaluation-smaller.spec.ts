import { expect, test, type Locator, type Page } from "@playwright/test";
import { evaluationPanel, evaluationPage, openEvaluation, scrollsSideways, turnOnNoteBar } from "./support/evaluation";
import { openSettings, roundLoaded } from "./support/roundPlayer";

/** The smaller evaluation and the note bar on the hosted sample site (D-069). */
const game = "/library/games/practice.1.ascent";

async function openReview(page: Page) {
  await page.goto(game);
  await roundLoaded(page);
}

const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
/** How big the map is drawn: the scale from its own units to the screen. */
const scaleNow = (page: Page) => page.locator(".review-map .map-board").first()
  .evaluate(board => (board as SVGSVGElement).getScreenCTM()!.a);
/** The map's scale once it has settled. */
async function mapScale(page: Page) {
  let last = NaN;
  await expect.poll(async () => {
    const before = last;
    last = await scaleNow(page);
    return last === before;
  }, { intervals: [150] }).toBe(true);
  return last;
}

for (const [width, height] of [[1440, 900], [1920, 1080]]) {
  test(`every panel is 400 pixels wide at ${width}x${height}, fits, and leaves the map as big as it was`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openReview(page);
    await page.waitForLoadState("networkidle");
    const scale = await mapScale(page);
    expect(Math.round((await box(page, ".review-side-column")).width)).toBe(400);
    // As big as with the panel's old width: the window's height sets the map's size here.
    const style = await page.addStyleTag({ content: ".review-grid { grid-template-columns: minmax(0, 1fr) 336px !important; }" });
    await expect.poll(() => mapScale(page)).toBeCloseTo(scale, 5);
    await style.evaluate(element => (element as Element).remove());

    await openEvaluation(page);
    expect(Math.round((await box(page, ".review-side-column")).width)).toBe(400);
    expect(await mapScale(page)).toBeCloseTo(scale, 5);
    expect(await scrollsSideways(page, ".review-evaluation-side")).toBe(false);

    await page.getByRole("button", { name: "Ask little homie" }).click();
    expect(Math.round((await box(page, ".review-side-column")).width)).toBe(400);

    for (const tab of ["Utility", "Heatmap", "Stats"] as const) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(page.getByRole("tabpanel", { name: tab })).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect(Math.round((await box(page, ".review-side-column")).width)).toBe(400);
      expect(await scrollsSideways(page, ".review-view-panel > *")).toBe(false);
    }
    await page.getByRole("tab", { name: "Economy" }).click();
    await expect(page.getByRole("tabpanel", { name: "Economy" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await scrollsSideways(page, ".review-view-panel > *")).toBe(false);
  });
}

/** Holds the panel's next movement halfway, as a slow machine can be past it before a check looks. */
const holdNextMove = (panel: Locator) => panel.evaluate((element) => {
  const move = element.animate.bind(element);
  element.animate = (...steps) => {
    delete (element as Partial<Element>).animate;
    const moving = move(...steps);
    moving.pause();
    moving.currentTime = Number(moving.effect!.getTiming().duration) / 2;
    return moving;
  };
});
const letGo = (panel: Locator) => panel.evaluate((element) => element.getAnimations().forEach((moving) => moving.play()));

test("full page grows and shrinks in one movement, and Esc brings it back with the focus kept", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReview(page);
  const evaluation = await openEvaluation(page);
  await evaluation.getByRole("textbox", { name: "Title", exact: true }).fill("Retake drills");
  const map = await box(page, ".review-map .map-board");
  const column = await box(page, ".review-side-column");
  const body = await box(page, ".review-body");
  const panel = evaluationPanel(page);
  const full = evaluation.getByRole("button", { name: "Full page" });

  await holdNextMove(panel);
  await full.click();
  await expect(panel).toHaveAttribute("data-place", "full");
  // Part way: clipped between the column and the whole review, with the page on its way to the middle.
  const during = await panel.evaluate(element => ({
    animations: element.getAnimations().length, clip: getComputedStyle(element).clipPath,
  }));
  expect(during.animations).toBeGreaterThan(0);
  const left = Number(/inset\(\S+ \S+ \S+ ([\d.]+)px\)/.exec(during.clip)?.[1] ?? -1);
  expect(left).toBeGreaterThanOrEqual(0);
  expect(left).toBeLessThan(column.x - body.x);
  await letGo(panel);
  await expect.poll(() => panel.evaluate(element => element.getAnimations().length)).toBe(0);
  expect(await panel.boundingBox()).toEqual(body);
  const reading = await box(page, ".review-evaluation-side .evaluation-page");
  expect(reading.width).toBeLessThanOrEqual(760);
  expect(Math.abs(reading.x + reading.width / 2 - (body.x + body.width / 2))).toBeLessThan(2);
  await expect(full).toBeFocused();
  // The map stays as it was, under the page.
  expect(await box(page, ".review-map .map-board")).toEqual(map);

  await holdNextMove(panel);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-place", "shrinking");
  await letGo(panel);
  await expect(panel).toHaveAttribute("data-place", "open");
  expect(await panel.boundingBox()).toEqual({ ...column, x: column.x + 1, width: column.width - 1 });
  await expect(full).toBeFocused();
  await expect(evaluation.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("Retake drills");
});

test("full page moves at once when the coach asks for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openReview(page);
  const evaluation = await openEvaluation(page);
  const panel = evaluationPanel(page);
  await evaluation.getByRole("button", { name: "Full page" }).click();
  await expect(panel).toHaveAttribute("data-place", "full");
  expect(await panel.evaluate(element => element.getAnimations().length)).toBe(0);
  await evaluation.getByRole("button", { name: "Full page" }).click();
  await expect(panel).toHaveAttribute("data-place", "open");
});

test("under the full page the map can't be reached, and a narrow window puts the evaluation back under it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReview(page);
  const evaluation = await openEvaluation(page);
  const panel = evaluationPanel(page);
  const play = page.getByRole("button", { name: "Play", exact: true });
  await evaluation.getByRole("button", { name: "Full page" }).click();
  await expect(panel).toHaveAttribute("data-place", "full");
  await expect(page.locator(".review-mapcol")).toHaveAttribute("inert", "");

  await page.setViewportSize({ width: 700, height: 900 });
  await expect(panel).toHaveAttribute("data-place", "open");
  await expect(page.locator(".review-mapcol")).not.toHaveAttribute("inert", "");
  await expect(play).toBeVisible();
  await expect(evaluation.getByRole("textbox", { name: "Title", exact: true })).toBeVisible();
});

test("copy link copies at once and says so by the button", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openReview(page);
  const evaluation = await openEvaluation(page);
  // No Save, no menu, no Share pop-up.
  await expect(evaluation.getByRole("button", { name: /^(Save|Share|More)/ })).toHaveCount(0);
  await evaluation.getByRole("textbox", { name: "Title", exact: true }).fill("Retake drills");
  await evaluation.getByRole("button", { name: "Text" }).click();
  await evaluation.getByRole("textbox", { name: "Text" }).fill("Trade the first pick faster");

  await evaluation.getByRole("button", { name: "Copy link" }).click();
  await expect(evaluation.locator(".evaluation-notice")).toHaveText("Link copied");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain("#v1.");
  const lines = JSON.parse(decodeURIComponent(new URL(link).hash.slice(4)));
  expect(lines).toEqual([["h1", "Retake drills"], ["p", "Trade the first pick faster"]]);
  await expect(evaluation.locator(".evaluation-notice")).toBeEmpty({ timeout: 5000 });
});

test("a note written during playback goes in with its moment, and opens from the evaluation", async ({ page }) => {
  await openReview(page);
  const field = await turnOnNoteBar(page);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForTimeout(1200);
  await field.click();
  await field.pressSequentially("Lurk goes mid");
  // Typing never stops the round, and Space is the note's.
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  const started = (await field.getAttribute("aria-label"))!.replace("Note at ", "");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expect(page.getByText("Added", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pause", exact: true }).click();

  const evaluation = await openEvaluation(page);
  const moment = evaluation.getByRole("button", { name: started });
  await expect(moment).toBeVisible();
  await expect(evaluation.getByRole("textbox", { name: "Text" })).toHaveValue("Lurk goes mid");
  await moment.click();
  await expect(evaluationPage(page)).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Replay", selected: true })).toBeVisible();
  const clock = started.split(", ")[1];
  await expect(page.getByRole("slider", { name: "Time in round" })).toHaveAttribute("aria-valuetext", new RegExp(`^${clock} of`));
});

test("an unfinished note is still there after the Library, and goes in with the moment it was started", async ({ page }) => {
  await openReview(page);
  const field = await turnOnNoteBar(page);
  await field.click();
  await field.pressSequentially("Lurk goes");
  const started = await field.getAttribute("aria-label");
  await page.getByRole("banner").getByRole("link", { name: "Library" }).click();
  await expect(page.getByRole("heading", { name: "Library", level: 1 })).toBeVisible();
  await page.goBack();
  await expect(field).toHaveValue("Lurk goes");
  await expect(field).toHaveAttribute("aria-label", started!);
  await field.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" mid");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Added", { exact: true })).toBeVisible();
  const evaluation = await openEvaluation(page);
  await expect(evaluation.getByRole("textbox", { name: "Text" })).toHaveValue("Lurk goes mid");
});

test("the note bar sits between the map and the timeline, and stays on after a reload", async ({ page }) => {
  await openReview(page);
  const mapBefore = await box(page, ".review-map");
  await turnOnNoteBar(page);
  await expect.poll(async () => (await box(page, ".note-bar")).height).toBeGreaterThan(40);
  const bar = await box(page, ".note-bar");
  const map = await box(page, ".review-map");
  const player = await box(page, ".round-player");
  // The map gives up its height; the bar covers neither the map nor the timeline.
  expect(map.height).toBeLessThan(mapBefore.height);
  expect(bar.y).toBeGreaterThanOrEqual(map.y + map.height - 1);
  expect(bar.y + bar.height).toBeLessThanOrEqual(player.y + 1);

  await page.reload();
  await roundLoaded(page);
  await expect(page.getByRole("button", { name: "Write while you watch" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("textbox", { name: /^Note at Round/ })).toBeVisible();
  await expect(page.getByRole("textbox", { name: /^Note at Round/ })).not.toBeFocused();

  await page.getByRole("button", { name: "Write while you watch" }).click();
  await expect.poll(async () => (await box(page, ".note-bar")).height).toBeLessThan(1);
});

test("a long evaluation with many notes and snapshots keeps its place going to full page and back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReview(page);
  for (let index = 0; index < 2; index++) {
    await page.getByRole("button", { name: /^Snapshot: .* players$/ }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Save to Evaluation" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  const field = await turnOnNoteBar(page);
  for (let index = 1; index <= 30; index++) {
    await field.fill(`Note ${index}: the lurk goes mid and the rest stack B, so the retake comes from Market.`);
    await field.press("Enter");
    await expect(field).toHaveValue("");
  }
  const evaluation = await openEvaluation(page);
  await expect(evaluation.getByRole("group", { name: /block \d+ of 32$/ })).toHaveCount(32);
  const panel = evaluationPanel(page);
  await evaluation.getByRole("group", { name: "Text, block 20 of 32" }).scrollIntoViewIfNeeded();
  await panel.evaluate(element => element.scrollBy(0, 1));
  // The first block that starts under the page's top bar, and how far down the panel it starts.
  const topBlock = () => panel.evaluate(element => {
    const panelTop = element.getBoundingClientRect().top;
    const top = panelTop + element.querySelector<HTMLElement>(".evaluation-top")!.offsetHeight - 1;
    const block = [...element.querySelectorAll<HTMLElement>(".evaluation-block")]
      .find(block => block.getBoundingClientRect().top >= top)!;
    return { name: block.getAttribute("aria-label"), at: Math.round(block.getBoundingClientRect().top - panelTop) };
  });
  // However far down, the bar with Full page, Copy link and Lock in stays at the top of the panel.
  const barTop = () => panel.evaluate(element =>
    Math.round(element.querySelector(".evaluation-top")!.getBoundingClientRect().top - element.getBoundingClientRect().top));
  expect(await barTop()).toBe(0);
  const before = await topBlock();
  // Pressed where it is, as a person does: Playwright's own click would first scroll a bar out of view back into it.
  const fullPage = (await evaluation.getByRole("button", { name: "Full page" }).boundingBox())!;
  await page.mouse.click(fullPage.x + fullPage.width / 2, fullPage.y + fullPage.height / 2);
  await expect(panel).toHaveAttribute("data-place", "full");
  await expect.poll(() => panel.evaluate(element => element.getAnimations().length)).toBe(0);
  expect(await scrollsSideways(page, ".review-evaluation-side")).toBe(false);
  // The same words stay in the same place each way, once the text has taken its new width.
  await expect.poll(topBlock).toEqual(before);
  expect(await barTop()).toBe(0);
  if (process.env.ROSTER_SHOTS) await page.screenshot({ path: `${process.env.ROSTER_SHOTS}/long-full.png` });
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-place", "open");
  await expect.poll(() => panel.evaluate(element => element.getAnimations().length)).toBe(0);
  expect(await scrollsSideways(page, ".review-evaluation-side")).toBe(false);
  await expect.poll(topBlock).toEqual(before);
  expect(await barTop()).toBe(0);
  if (process.env.ROSTER_SHOTS) await page.screenshot({ path: `${process.env.ROSTER_SHOTS}/long-open.png` });
});

test("a shared evaluation prints dark words on white paper", async ({ page }) => {
  const lines = [["h1", "Retake drills"], ["h2", "B site"], ["p", "Hold the smoke until the spike is down."]];
  await page.goto(`/evaluation/index.html#v1.${encodeURIComponent(JSON.stringify(lines))}`);
  await expect(page.getByRole("heading", { name: "Retake drills" })).toBeVisible();
  const colours = () => page.evaluate(() => ["h1", "h2", "p"].map(tag => getComputedStyle(document.querySelector(tag)!).color));
  expect(await colours()).toEqual(["rgb(236, 232, 225)", "rgb(236, 232, 225)", "rgb(185, 182, 176)"]);
  // The page's scrollbar is dark too, which shows where one takes room, as on Windows.
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("html")).toHaveCSS("color-scheme", "normal");
  expect(await colours()).toEqual(["rgb(17, 17, 17)", "rgb(17, 17, 17)", "rgb(34, 34, 34)"]);
});

test("a shared evaluation never calls a good link incomplete while it loads", async ({ page }) => {
  let arrive = () => {};
  const held = new Promise<void>(resolve => { arrive = resolve; });
  await page.route("**/evaluation/reader.js", async route => { await held; await route.continue(); });
  const address = "/evaluation/index.html";
  await page.goto(`${address}#v1.${encodeURIComponent(JSON.stringify([["h1", "Retake drills"]]))}`, { waitUntil: "commit" });
  const article = page.locator("article");
  await expect(page.getByText("Read only")).toBeVisible();
  await expect(article.getByText("The notes didn't load. Reload the page.")).toBeHidden();
  await expect(article).not.toContainText("complete link");
  arrive();
  await expect(article).toHaveText("Retake drills");
  // Without the notes in the address, it says what to do.
  await page.goto("about:blank");
  await page.goto(address);
  await expect(article).toHaveText("Open the complete link from your coach to read their notes.");
  await expect(article.locator("p")).toHaveCSS("color", "rgb(255, 107, 107)");
});

test("a shared evaluation says so when its notes never load", async ({ page }) => {
  await page.route("**/evaluation/reader.js", route => route.abort());
  await page.goto("/evaluation/index.html#v1.invented");
  await expect(page.getByText("The notes didn't load. Reload the page.")).toBeVisible({ timeout: 12_000 });
  await expect(page.getByText("The notes didn't load. Reload the page.")).toHaveCSS("color", "rgb(255, 107, 107)");
});

test("a shared evaluation opens with more than 500 notes, as when two edits were put together", async ({ page }) => {
  const lines = [["h1", "Plans"], ...Array.from({ length: 501 }, (_, index) => ["p", `Call ${index + 1}`])];
  await page.goto(`/evaluation/index.html#v1.${encodeURIComponent(JSON.stringify(lines))}`);
  await expect(page.locator("article > *")).toHaveCount(502);
  await expect(page.locator("article > p").last()).toHaveText("Call 501");
});

test("on a phone the note bar is turned on from Settings, and the clock keeps its place", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openReview(page);
  await expect(page.getByRole("button", { name: "Write while you watch" })).toBeHidden();
  const settings = await openSettings(page);
  const toggle = settings.getByRole("switch", { name: "Write while you watch" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("textbox", { name: /^Note at Round \d+/ })).toBeVisible();
  // The controls stay on one row once the bar has opened.
  await expect.poll(() => page.locator(".note-bar").evaluate(bar => bar.getAnimations({ subtree: true }).length)).toBe(0);
  const clock = (await page.locator(".round-player-clock").boundingBox())!;
  const play = (await page.getByRole("button", { name: "Play", exact: true }).boundingBox())!;
  expect(clock.y).toBeGreaterThan(play.y);
  expect(clock.y + clock.height).toBeLessThan(play.y + play.height);
});

for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]]) {
  test(`the link to copy by hand stays inside the evaluation at ${width}x${height}, and Esc goes back to the button`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("refused")) } });
    });
    await openReview(page);
    const evaluation = await openEvaluation(page);
    await evaluation.getByRole("button", { name: "Text", exact: true }).click();
    await page.keyboard.type("Hold mid");
    await evaluation.getByRole("button", { name: "Text", exact: true }).click();
    await page.keyboard.type("Team Liquid and Sentinels both rush B");
    await evaluation.getByRole("button", { name: "Copy link" }).click();
    const field = evaluation.getByRole("textbox", { name: /^Couldn't copy/ });
    await expect(field).toBeFocused();
    await expect(evaluation.locator(".evaluation-notice")).toContainText("1 note left out");
    const [panel, notice] = [await box(page, ".evaluation-page"), await box(page, ".evaluation-notice")];
    expect(notice.x).toBeGreaterThanOrEqual(panel.x + 4);
    expect(notice.x + notice.width).toBeLessThanOrEqual(panel.x + panel.width - 4);
    if (process.env.ROSTER_SHOTS) await page.screenshot({ path: `${process.env.ROSTER_SHOTS}/link-${width}.png`, animations: "disabled" });
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(evaluation.getByRole("button", { name: "Copy link" })).toBeFocused();
  });
}
