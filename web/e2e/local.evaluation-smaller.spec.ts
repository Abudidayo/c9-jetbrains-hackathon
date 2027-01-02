import { expect, test, type Page } from "@playwright/test";
import { evaluationPage, openEvaluation, turnOnNoteBar } from "./support/evaluation";
import { roundLoaded } from "./support/roundPlayer";
import { signIn } from "./support/session";

/**
 * The smaller evaluation on the coach's own app, saved by the local service (D-069): notes from the note bar, the
 * copied link, full page, and two tabs at once. Each test has its own invented game, so their evaluations stay apart.
 */
const work = (game: string) => `/api/work/games/${game}/evaluation`;
const title = (page: Page) => page.getByRole("textbox", { name: "Title", exact: true });
/** Signs in and starts the game with nothing saved for it, so repeated runs start alike. */
async function fresh(page: Page, game: string) {
  await signIn(page);
  expect((await page.request.delete(`/api/work/games/${game}`)).ok()).toBe(true);
}
const saved = (page: Page, game: string) => page.waitForResponse(response =>
  response.request().method() === "PUT" && response.url().endsWith(work(game)) && response.ok());

test("a note from the note bar is saved with its moment, and Copy link leaves the moment out", async ({ page, context }) => {
  const game = "ex2-paper-2.1.ascent";
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await fresh(page, game);
  await page.goto(`/library/games/${game}`);
  await roundLoaded(page);
  // The evaluation is read when the note bar opens; a note sent before that gets plain words and keeps its text.
  const read = page.waitForResponse(response => response.request().method() === "GET" && response.url().endsWith(work(game)));
  const field = await turnOnNoteBar(page);
  await read;
  await page.getByRole("slider", { name: "Time in round" }).fill("42");
  await field.fill("Their lurk goes mid");
  const moment = (await field.getAttribute("aria-label"))!.replace("Note at ", "");
  const saving = saved(page, game);
  await field.press("Enter");
  await saving;
  const document = await (await page.request.get(work(game))).json();
  expect(document.content.blocks).toEqual([
    { id: expect.any(String), kind: "text", text: "Their lurk goes mid", moment: { round_number: 1, seconds: 42 } },
  ]);
  expect(moment).toBe("Round 1, 0:42");

  const evaluation = await openEvaluation(page);
  await expect(evaluation.getByRole("button", { name: "Round 1, 0:42" })).toBeVisible();
  await evaluation.getByRole("button", { name: "Copy link" }).click();
  await expect(evaluation.locator(".evaluation-notice")).toHaveText("Link copied");
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(decodeURIComponent(new URL(link).hash.slice(4)))).toEqual([["h1", "Evaluation"], ["p", "Their lurk goes mid"]]);

  // Full page and back keep the note and its way back to the moment.
  await evaluation.getByRole("button", { name: "Full page" }).click();
  await expect(page.locator(".review-evaluation-side")).toHaveAttribute("data-place", "full");
  await evaluation.getByRole("button", { name: "Round 1, 0:42" }).click();
  await expect(evaluationPage(page)).toHaveCount(0);
  await expect(page.getByRole("slider", { name: "Time in round" })).toHaveAttribute("aria-valuetext", /^0:42 of/);
});

test("a save already on its way waits for Unlock and save when another tab locks it in, even after leaving", async ({ page, context }) => {
  const game = "ex2-thieves.1.ascent";
  const review = `/library/games/${game}`;
  await fresh(page, game);
  await page.goto(review);
  await openEvaluation(page);
  const first = saved(page, game);
  await title(page).fill("Agreed");
  await first;

  const other = await context.newPage();
  await other.goto(review);
  await openEvaluation(other);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await other.route(`**${work(game)}`, async route => {
    if (route.request().method() === "PUT") await held;
    await route.continue();
  });
  const sent = other.waitForRequest(request => request.method() === "PUT" && request.url().endsWith(work(game)));
  await title(other).fill("Changed in tab B");
  await sent;
  try {
    const locking = saved(page, game);
    await page.getByRole("button", { name: "Lock in", exact: true }).click();
    await locking;
  } finally {
    release();
  }

  const alert = other.getByRole("alert").filter({ hasText: "Locked in elsewhere. Your changes are not saved." });
  await expect(alert).toBeVisible();
  await expect(alert.locator(".form-error")).toHaveCSS("color", "rgb(255, 107, 107)");
  // The lock holds, and tab B keeps what was typed.
  await other.waitForTimeout(800);
  expect(await (await page.request.get(work(game))).json()).toMatchObject({ status: "Done", content: { title: "Agreed" } });
  await expect(title(other)).toHaveValue("Changed in tab B");

  // Leaving the review and coming back in the same tab offers the same words and the same way on.
  await other.getByRole("link", { name: "Library", exact: true }).click();
  await other.goBack();
  await openEvaluation(other);
  await expect(title(other)).toHaveValue("Changed in tab B");
  const unlocking = saved(other, game);
  await alert.getByRole("button", { name: "Unlock and save" }).click();
  await unlocking;
  expect(await (await page.request.get(work(game))).json())
    .toMatchObject({ status: "In progress", content: { title: "Changed in tab B" } });

  // Back in tab A, the evaluation is read again.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(title(page)).toHaveValue("Changed in tab B");
  await expect(title(page)).toBeEditable();
  const locking = saved(other, game);
  await other.getByRole("button", { name: "Lock in", exact: true }).click();
  await locking;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(title(page)).not.toBeEditable();
});

for (const full of [false, true]) {
  test(`a held block follows the pointer while the ${full ? "full page" : "panel"} scrolls, and lands where the line shows`, async ({ page }) => {
    const game = "ex2-open.1.ascent";
    await page.setViewportSize({ width: 1440, height: 720 });
    await signIn(page);
    await page.route(`**${work(game)}`, async route => {
      if (route.request().method() === "PUT") return route.fulfill({ status: 204, headers: { ETag: '"next"' } });
      await route.fulfill({ headers: { ETag: '"original"' }, json: {
        schema_version: 1, updated_at: new Date().toISOString(), status: "In progress", content: {
          title: "Long evaluation",
          blocks: Array.from({ length: 55 }, (_, i) => ({ id: `b${i}`, kind: "text", text: `Note ${i}` })),
        },
      } });
    });
    await page.goto(`/library/games/${game}`);
    const evaluation = await openEvaluation(page);
    if (full) {
      await evaluation.getByRole("button", { name: "Full page" }).click();
      await expect(page.locator(".review-evaluation-side")).toHaveAttribute("data-place", "full");
      await expect.poll(() => page.locator(".review-evaluation-side").evaluate(element => element.getAnimations().length)).toBe(0);
    }
    const grip = page.locator(".evaluation-grip").first();
    await grip.hover({ force: true });
    const start = (await grip.boundingBox())!;
    const x = start.x + start.width / 2;
    const offset = start.height / 2;
    const scroller = page.locator(".review-evaluation-side");
    const area = (await scroller.boundingBox())!;
    const bottom = area.y + area.height;
    await page.mouse.move(x, start.y + offset);
    await page.mouse.down();
    // Held at the bottom edge, the panel scrolls by itself.
    await page.mouse.move(x, bottom - 8, { steps: 6 });
    const scrollTop = () => scroller.evaluate(element => element.scrollTop);
    await expect.poll(scrollTop, { timeout: 1500 }).toBeGreaterThan(0);
    const pointer = bottom - 100;
    await page.mouse.move(x, pointer);
    await page.mouse.wheel(0, 10_000);
    await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(2);
    await page.mouse.move(x, pointer + 8);
    const heldAt = (await page.locator(".is-dragging .evaluation-grip").boundingBox())!;
    const line = (await page.locator(".evaluation-drop.is-shown").boundingBox())!;
    const saving = page.waitForRequest(request => request.method() === "PUT" && request.url().endsWith(work(game)));
    await page.mouse.up();
    const blocks = (await saving).postDataJSON().content.blocks as { id: string }[];
    // The block stayed under the pointer, and landed where the line was, near the end.
    expect(Math.abs(heldAt.y + offset - pointer - 8)).toBeLessThan(3);
    const landed = blocks.findIndex(block => block.id === "b0");
    expect(landed).toBeGreaterThan(45);
    const neighbour = page.locator(`.evaluation-block[data-id="${blocks[landed - 1].id}"]`);
    const above = (await neighbour.boundingBox())!;
    expect(Math.abs(above.y + above.height - line.y)).toBeLessThan(24);
  });
}

test("the add buttons between blocks pass under the bar when the panel scrolls, so Copy link gets the click", async ({ page, context }) => {
  const game = "ex2-open.1.ascent";
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page);
  const saves: unknown[] = [];
  await page.route(`**${work(game)}`, async route => {
    if (route.request().method() === "PUT") {
      saves.push(route.request().postDataJSON());
      return route.fulfill({ status: 204, headers: { ETag: '"next"' } });
    }
    await route.fulfill({ headers: { ETag: '"original"' }, json: {
      schema_version: 1, updated_at: new Date().toISOString(), status: "In progress", content: {
        title: "Long evaluation",
        blocks: Array.from({ length: 35 }, (_, i) => ({ id: `b${i}`, kind: "text", text: `Note ${i}` })),
      },
    } });
  });
  await page.goto(`/library/games/${game}`);
  const evaluation = await openEvaluation(page);
  const copy = evaluation.getByRole("button", { name: "Copy link" });
  // The gap before the sixth block, where its add buttons show on hover, is scrolled under Copy link.
  const gap = page.locator(".evaluation-insert").nth(5);
  const under = async () => {
    const [button, between] = [(await copy.boundingBox())!, (await gap.boundingBox())!];
    return between.y + between.height / 2 - (button.y + button.height / 2);
  };
  await page.locator(".review-evaluation-side").evaluate((element, by) => element.scrollBy(0, by), await under());
  expect(Math.abs(await under())).toBeLessThan(4);

  const button = (await copy.boundingBox())!;
  await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2);
  await expect(gap).toHaveCSS("opacity", "0");
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await expect(evaluation.getByText("Link copied")).toBeVisible();
  await expect(page.locator(".evaluation-block")).toHaveCount(35);
  expect(saves).toEqual([]);
});

test("the evaluation fits a phone while it is still being read", async ({ page }) => {
  const game = "ex2-open.1.ascent";
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  let answer = () => {};
  const held = new Promise<void>(resolve => { answer = resolve; });
  await page.route(`**${work(game)}`, async route => {
    if (route.request().method() === "GET") await held;
    await route.fallback();
  });
  await page.goto(`/library/games/${game}`);
  await roundLoaded(page);
  await page.getByRole("tab", { name: "Evaluation" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Loading your evaluation..." })).toBeAttached();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  answer();
  await expect(title(page)).toBeVisible();
});
