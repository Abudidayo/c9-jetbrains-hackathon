import { expect, test, type Locator, type Page } from "@playwright/test";
import { drawingTools, expectRound, openRounds, roundButton, roundChip } from "./support/roundPlayer";
import { bounds, drag, openReview } from "./support/reviewTools";

type Point = { x: number; y: number };

async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  let at: Point;
  const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: Point[] = []) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  return {
    async start(point: Point) {
      at = point;
      await send("touchStart", [at]);
    },
    async move(point: Point) {
      for (let step = 1; step <= 8; step++) {
        await send("touchMove", [{ x: at.x + (point.x - at.x) * step / 8, y: at.y + (point.y - at.y) * step / 8 }]);
      }
      at = point;
    },
    async end() {
      await send("touchEnd");
      // On Linux and Android a browser takes a tap this soon after a swipe for a stop to the scroll, and ignores it.
      await page.waitForTimeout(300);
    },
  };
}

async function swipe(page: Page, from: Point, to: Point) {
  const touch = await finger(page);
  await touch.start(from);
  await touch.move(to);
  await touch.end();
}

async function pointIn(locator: Locator, x: number, y: number) {
  const box = await bounds(locator);
  return { x: box.x + x * box.width, y: box.y + y * box.height };
}

async function evidence(page: Page, number: number, subject: string) {
  const folder = process.env.FINGER_FIX_SHOTS;
  const phase = process.env.FINGER_FIX_PHASE;
  if (folder && phase) {
    await page.screenshot({ path: `${folder}/finger-${number}-${subject}-${page.viewportSize()?.width}-${phase}.png`,
      animations: "disabled" });
  }
}

const drawing = (page: Page, kind: string) => page.locator(`.coach-drawings [data-drawing="${kind}"]`);
const surface = (page: Page) => page.locator(".draw-surface");
const tool = (page: Page, name: string) => drawingTools(page).getByRole("button", { name, exact: true });
/** Picks a tool by tap. A slow machine can still ignore a tap after a swipe, so it is tapped until it is picked. */
const pick = (page: Page, name: string) => expect(async () => {
  await tool(page, name).tap();
  await expect(tool(page, name)).toHaveAttribute("aria-pressed", "true", { timeout: 500 });
}).toPass({ timeout: 10_000 });
const scroll = (page: Page) => page.evaluate(() => window.scrollY);
/** Scrolls the page down with a finger. A slow machine can ignore a swipe too, so it is made again until the page moves. */
const swipeDown = (page: Page, from: Point, to: Point, before: number) => expect(async () => {
  await swipe(page, from, to);
  await expect.poll(() => scroll(page), { timeout: 1_000 }).toBeGreaterThan(before);
}).toPass({ timeout: 10_000 });
const camera = (page: Page) => page.getByRole("button", { name: "Take a snapshot", exact: true });
const pencil = (page: Page) => page.getByRole("button", { name: "Highlight something to ask about" });
const note = (page: Page) => page.locator(".snapshot-note");
const question = (page: Page) => page.locator(".ask-composer");
const killMark = (page: Page) => page.locator('.round-player-mark[data-kind="kill"]').first();
const timelineTip = (page: Page) => page.locator(".round-player-tip");

test.describe("touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });

  for (const [width, height] of [[390, 844], [820, 1180], [1180, 820]]) {
    test(`a finger draws and erases on the map at ${width}x${height}`, async ({ page }) => {
      await openReview(page, width, height);
      await pick(page, "Pen");
      const before = await scroll(page);
      const from = await pointIn(surface(page), .4, .6);
      const to = await pointIn(surface(page), .65, .37);
      await swipe(page, from, to);
      await evidence(page, 56, "pen");
      await expect(drawing(page, "Pen")).toHaveJSProperty("tagName", "polyline");
      expect(await scroll(page)).toBe(before);

      await pick(page, "Erase");
      await swipe(page, await pointIn(surface(page), .4, .68), await pointIn(surface(page), .4, .5));
      await expect(drawing(page, "Pen")).toHaveCount(0);

      await pick(page, "Arrow");
      await swipe(page, await pointIn(surface(page), .39, .6), await pointIn(surface(page), .62, .4));
      await expect(drawing(page, "Arrow")).toBeVisible();
    });
  }

  test("two fingers zoom the map without drawing, and one finger then draws right under itself", async ({ page }) => {
    await openReview(page, 820, 1180);
    await pick(page, "Pen");
    const board = page.locator("svg.map-board");
    const width = async () => Number((await board.getAttribute("viewBox"))!.split(" ")[2]);
    const middle = await pointIn(board, .5, .5);
    const cdp = await page.context().newCDPSession(page);
    const pinch = (type: "touchStart" | "touchMove" | "touchEnd", apart?: number) => cdp.send("Input.dispatchTouchEvent", {
      type, touchPoints: apart === undefined ? [] : [{ x: middle.x - apart, y: middle.y, id: 0 }, { x: middle.x + apart, y: middle.y, id: 1 }],
    });
    // The first finger lands a moment before the second, as on a real screen.
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: middle.x - 60, y: middle.y, id: 0 }] });
    await pinch("touchStart", 60);
    for (const apart of [80, 110, 150]) await pinch("touchMove", apart);
    await pinch("touchEnd");
    await expect.poll(width).toBeLessThan(600);
    await expect(drawing(page, "Pen")).toHaveCount(0);

    const from = { x: middle.x - 90, y: middle.y - 40 };
    const to = { x: middle.x + 70, y: middle.y + 60 };
    await swipe(page, from, to);
    const stroke = await bounds(drawing(page, "Pen"));
    expect(Math.abs(stroke.x - from.x)).toBeLessThan(6);
    expect(Math.abs(stroke.y - from.y)).toBeLessThan(6);
    expect(Math.abs(stroke.x + stroke.width - to.x)).toBeLessThan(6);
    expect(Math.abs(stroke.y + stroke.height - to.y)).toBeLessThan(6);
  });

  test("Move leaves an empty spot to page scroll and keeps a carried drawing", async ({ page }) => {
    await openReview(page, 390, 844);
    const from = await pointIn(surface(page), .4, .43);
    await pick(page, "Pen");
    await swipe(page, from, { x: from.x + 50, y: from.y + 14 });
    const stroke = drawing(page, "Pen");
    await expect(stroke).toBeVisible();
    await pick(page, "Move");
    const original = await stroke.getAttribute("points");
    const pos = await pointIn(stroke, .5, .5);
    await swipe(page, pos, { x: pos.x, y: pos.y + 50 });
    await expect(stroke).not.toHaveAttribute("points", original!);

    const touch = await finger(page);
    const moved = await pointIn(stroke, .5, .5);
    await touch.start(moved);
    await touch.move({ x: moved.x - 20, y: moved.y + 20 });
    const erase = page.locator(".draw-erase");
    await expect(erase).toHaveAttribute("data-shown", "true");
    await touch.move(await pointIn(erase, .5, .5));
    await expect(erase).toHaveAttribute("data-over", "true");
    await touch.end();
    await expect(stroke).toHaveCount(0);

    const before = await scroll(page);
    await swipeDown(page, await pointIn(surface(page), .55, .83), await pointIn(surface(page), .55, .3), before);
  });

  test("a finger places and aims a Vision marker", async ({ page }) => {
    await openReview(page, 390, 844);
    await tool(page, "Marker").tap();
    await page.getByRole("button", { name: "Vision", exact: true }).tap();
    const at = await pointIn(surface(page), .55, .55);
    await swipe(page, at, { x: at.x + 60, y: at.y });
    await expect(drawing(page, "Vision")).toBeVisible();
    await pick(page, "Move");
    const handle = page.getByRole("slider", { name: "Aim Vision" });
    await expect(handle).toHaveAttribute("aria-valuenow", "90");
    const start = await pointIn(handle, .5, .5);
    await swipe(page, start, { x: at.x, y: at.y + 65 });
    await expect(handle).toHaveAttribute("aria-valuenow", "180");
  });

  test("the other markers can be placed with one finger", async ({ page }) => {
    await openReview(page, 390, 844);
    for (const [index, name] of ["Spike", "Danger", "Unsure", "Star", "Flag"].entries()) {
      await tool(page, "Marker").tap();
      await page.getByRole("button", { name, exact: true }).tap();
      const start = await pointIn(surface(page), .34 + index * .11, .57);
      await swipe(page, start, { x: start.x + 18, y: start.y - 25 });
      await expect(drawing(page, name)).toHaveCount(1);
    }
  });

  for (const [name, openPicker, dialog] of [["camera", camera, note], ["pencil", pencil, question]] as const) {
    test(`a finger can pick a box or tap the map with the ${name}`, async ({ page }) => {
      await openReview(page, 390, 844);
      await openPicker(page).tap();
      const before = await scroll(page);
      const from = await pointIn(surface(page), .37, .61);
      const to = await pointIn(surface(page), .65, .36);
      const touch = await finger(page);
      await touch.start(from);
      await touch.move(to);
      await expect.soft(page.locator(".snapshot-box")).toBeVisible({ timeout: 1500 });
      await evidence(page, 57, name);
      await touch.end();
      await expect(dialog(page)).toBeVisible({ timeout: 3000 });
      if (name === "camera") {
        await expect(note(page).locator(".snapshot-map:not([data-whole])")).toHaveCount(1);
      } else {
        expect(Number(await page.locator(".ask-highlight-box").getAttribute("width"))).toBeGreaterThan(240);
      }
      expect(await scroll(page)).toBe(before);
      await dialog(page).getByRole("button", { name: "Close", exact: true }).tap();

      await openPicker(page).tap();
      await page.touchscreen.tap(from.x, from.y);
      await expect(dialog(page)).toBeVisible();
      if (name === "camera") await expect(note(page).locator(".snapshot-map[data-whole]")).toHaveCount(1);
      await dialog(page).getByRole("button", { name: "Close", exact: true }).tap();

      await openPicker(page).tap();
      await swipeDown(page, { x: 196, y: 803 }, { x: 196, y: 705 }, before);
      await expect(dialog(page)).toBeHidden();
      const roster = page.locator('[data-snapshot-label="Replay: Cloud9 players"]');
      await roster.getByText("Tamsin", { exact: true }).tap();
      await expect(dialog(page)).toBeVisible();
    });
  }

  test("the snapshot note stays inside a short or turned screen and can save", async ({ page }) => {
    for (const [width, height, subject] of [[390, 420, "note-short"], [844, 390, "note-sideways"]] as const) {
      await test.step(subject, async () => {
        await openReview(page, 390, 844);
        await page.getByRole("button", { name: "Snapshot: Cloud9 players", exact: true }).tap();
        const field = note(page).getByRole("textbox", { name: "Note" });
        const words = "Watch the last rotation in this round. ".repeat(35);
        await field.fill(words);
        await page.setViewportSize({ width, height });
        await evidence(page, 58, subject);
        await expect.soft(note(page)).toBeInViewport({ ratio: 1, timeout: 2500 });
        await expect.soft(field).toHaveValue(words);
        const save = note(page).getByRole("button", { name: "Save to Evaluation" });
        await note(page).evaluate(element => { element.scrollTop = element.scrollHeight; });
        await evidence(page, 58, `${subject}-save`);
        const visible = await save.boundingBox();
        const window = page.viewportSize()!;
        if (visible && visible.y + visible.height <= window.height) {
          await save.tap();
          await expect(note(page)).toBeHidden();
        } else {
          expect.soft(visible && visible.y + visible.height <= window.height, "Save is reachable inside the note").toBe(true);
        }
      });
    }
  });

  test("the pencil question and Send stay visible after resizing", async ({ page }) => {
    await openReview(page, 390, 844);
    await pencil(page).tap();
    const center = await pointIn(surface(page), .55, .55);
    await page.touchscreen.tap(center.x, center.y);
    const field = question(page).getByRole("textbox", { name: "Your question" });
    await field.fill("How do they hold this spot?");
    for (const [width, height] of [[390, 420], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await evidence(page, 58, "question");
      await expect(question(page)).toBeInViewport({ ratio: 1 });
      await expect(field).toBeInViewport({ ratio: 1 });
      await expect(question(page).getByRole("button", { name: "Send" })).toBeInViewport({ ratio: 1 });
    }
  });

  test("tapping marks shows their words, and playing or leaving clears them", async ({ page }) => {
    await openReview(page, 390, 844);
    const kill = killMark(page);
    await kill.tap();
    await evidence(page, 59, "skull");
    await expect.soft(timelineTip(page)).toContainText("killed", { timeout: 1500 });
    const hit = await bounds(kill);
    expect.soft(hit.height).toBeGreaterThanOrEqual(24);
    expect.soft(hit.width).toBeGreaterThanOrEqual(16);
    expect.soft(hit.width).toBeLessThanOrEqual(24);

    await page.getByRole("button", { name: "Play", exact: true }).tap();
    await expect(timelineTip(page)).toBeHidden();
    await page.getByRole("button", { name: "Pause", exact: true }).tap();
    await kill.tap();
    await page.keyboard.press("]");
    await expectRound(page, 2);
    await expect(timelineTip(page)).toBeHidden();
    await kill.tap();
    await roundButton(page).tap();
    await expect(timelineTip(page)).toBeHidden();
  });

  test("a finger can read an ability dot through the scrubber", async ({ page }) => {
    await openReview(page, 390, 844);
    const cast = page.locator('.round-player-mark[data-kind="cast"]').first();
    await cast.scrollIntoViewIfNeeded();
    const at = await pointIn(cast, .5, .5);
    const time = page.getByRole("slider", { name: "Time in round" });
    const before = await time.inputValue();
    await page.touchscreen.tap(at.x, at.y);
    await evidence(page, 59, "ability");
    await expect(timelineTip(page)).toContainText((await cast.getAttribute("aria-label"))!.split(", ").slice(0, -1).join(", "));
    await expect(time).not.toHaveValue(before);
    const bar = page.locator(".round-player-track");
    const end = await pointIn(bar, .88, .5);
    await swipe(page, await pointIn(bar, .19, .5), end);
    await expect.poll(async () => Number(await time.inputValue()) / Number(await time.getAttribute("max"))).toBeCloseTo(.88, 1);
  });

  test("tapping a buy row shows the player's loadout", async ({ page }) => {
    await openReview(page, 390, 844);
    await roundButton(page).tap();
    await (await roundChip(page, 5)).tap();
    const card = page.getByRole("region", { name: "Round 5 player loadouts" });
    const row = card.locator('button.round-buy-side[data-side="left"]').first();
    await row.locator(".round-buy-face").tap();
    await evidence(page, 61, "loadout");
    const tip = page.locator(".round-buy-tip");
    await expect(tip).toHaveText((await row.getAttribute("aria-label"))!);
    await expect(tip).toBeInViewport({ ratio: 1 });
    await expect(card.locator("[title]")).toHaveCount(0);
  });
});

test("the drawing area takes programmatic focus but never a Tab stop", async ({ page }) => {
  await openReview(page);
  const area = page.getByRole("group", { name: "Drawing area" });
  const move = tool(page, "Move");
  await move.focus();
  await page.keyboard.press("Shift+Tab");
  await evidence(page, 63, "drawing-focus");
  await expect(area).not.toBeFocused();
  await area.focus();
  await expect(area).toBeFocused();
  await expect(area).toHaveAttribute("tabindex", "-1");
});

test("buy rows show their loadouts on hover and through the card's arrow keys", async ({ page }) => {
  await openReview(page);
  const rounds = await openRounds(page);
  const chip = rounds.getByRole("radio", { name: /^Round 1,/ });
  const card = page.getByRole("region", { name: "Round 1 player loadouts" });
  await chip.focus();
  await page.keyboard.press("Enter");
  await expect(card).toBeFocused();
  const left = card.locator('button.round-buy-side[data-side="left"]').first();
  // The card opens before the buys are in, which takes seconds on a slow machine.
  await expect(left).toBeVisible();
  await page.keyboard.press("ArrowDown");
  const right = card.locator('button.round-buy-side[data-side="right"]').first();
  const tip = page.locator(".round-buy-tip");
  await expect(left).toBeFocused();
  await expect(tip).toHaveText((await left.getAttribute("aria-label"))!);
  await right.locator(".round-buy-face").hover();
  await expect(tip).toHaveText((await right.getAttribute("aria-label"))!);
  await page.keyboard.press("Tab");
  await expect(chip).toBeFocused();
  await expect(card).toBeHidden();
});

test("the running clock is readable without a live role", async ({ page }) => {
  await openReview(page);
  const clock = page.locator(".round-player-clock");
  const start = await clock.textContent();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(clock).not.toHaveText(start!);
  await evidence(page, 60, "clock");
  await expect(clock.getByRole("status")).toHaveCount(0);
});

test("a mouse can draw, move, erase and pick a map box at 1440x900", async ({ page }) => {
  await openReview(page);
  await tool(page, "Pen").click();
  const from = await pointIn(surface(page), .38, .47);
  await drag(page, from.x, from.y, from.x + 110, from.y + 20);
  const stroke = drawing(page, "Pen");
  await expect(stroke).toBeVisible();
  await tool(page, "Move").click();
  const at = await pointIn(stroke, .5, .5);
  const points = await stroke.getAttribute("points");
  await drag(page, at.x, at.y, at.x, at.y + 45);
  await expect(stroke).not.toHaveAttribute("points", points!);
  await tool(page, "Erase").click();
  const moved = await pointIn(stroke, .5, .5);
  await drag(page, moved.x, moved.y - 35, moved.x, moved.y + 35);
  await expect(stroke).toHaveCount(0);

  for (const [openPicker, dialog] of [[camera, note], [pencil, question]] as const) {
    await openPicker(page).click();
    await drag(page, from.x, from.y, from.x + 90, from.y + 90);
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole("button", { name: "Close", exact: true }).click();
  }
});
