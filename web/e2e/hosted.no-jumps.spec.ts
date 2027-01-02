import { expect, test, type Page } from "@playwright/test";
import { evaluationPanel, openEvaluation } from "./support/evaluation";
import { roundLoaded } from "./support/roundPlayer";

/** Nothing on screen jumps while something loads, opens or turns round. */
const game = "/library/games/showmatch.1.ascent";

test.use({ viewport: { width: 1440, height: 900 } });

/** Holds the answers to requests matching `url` until `release` is called. */
async function hold(page: Page, url: string) {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(url, async route => { await held; await route.continue(); });
  return () => release();
}

/** Writes down the box of the first element matching `selector` on every frame, each time it changes. */
async function watch(page: Page, selector: string) {
  await page.evaluate(selector => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    const look = () => {
      const element = document.querySelector(selector);
      const box = element?.getBoundingClientRect();
      const now = box ? [box.x, box.y, box.width, box.height].map(Math.round).join(",") : "-";
      if (seen.at(-1) !== now) seen.push(now);
      if ((window as unknown as { seen?: string[] }).seen === seen) requestAnimationFrame(look);
    };
    look();
  }, selector);
  return () => page.evaluate(() => {
    const { seen } = window as unknown as { seen: string[] };
    delete (window as unknown as { seen?: string[] }).seen;
    return seen.filter(box => box !== "-");
  });
}

for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]]) {
  test(`at ${width}px a game opens in the boxes of its loading picture`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/api\/games\/[^/]+$/, async route => { await held; await route.continue(); });
    await page.goto(game);
    await expect(page.getByRole("status").filter({ hasText: "Loading game..." })).toBeAttached();
    const boxes = (parts: string[]) => page.evaluate(parts => parts.map(selector => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      return box ? [box.x, box.y, box.width, box.height].map(Math.round) : null;
    }), parts);
    // The tabs, the map, the round player under it and the panel's top corner, the panel being as long as its words.
    const opening = await boxes([".review-tabs", ".review-map", ".loading-review-player", ".review-side-column"]);
    release();
    await roundLoaded(page);
    const opened = await boxes([".review-tabs", ".review-map", ".round-player", ".review-side-column"]);
    const sides = [4, 4, 4, width > 760 ? 4 : 3];
    expect(opening.map((box, index) => box?.slice(0, sides[index])))
      .toEqual(opened.map((box, index) => box?.slice(0, sides[index])));
  });
}

test("the map keeps its size while the next round loads", async ({ page }) => {
  await page.goto(game);
  await roundLoaded(page);
  const release = await hold(page, "**/api/games/*/rounds/**");
  const seen = await watch(page, ".review-map .map-board");
  await page.getByRole("button", { name: "Next round" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Loading round/ })).toBeAttached();
  await page.waitForTimeout(300);
  release();
  await roundLoaded(page);
  await expect(page.getByRole("status").filter({ hasText: /^Loading round/ })).toHaveCount(0);
  expect(new Set(await seen()).size).toBe(1);
});

for (const tab of ["Utility", "Heatmap"] as const) {
  test(`${tab}: the map keeps its place and size when the first answer comes`, async ({ page }) => {
    await page.goto(game);
    await roundLoaded(page);
    const release = await hold(page, "**/api/games/*/stats/**");
    await page.getByRole("tab", { name: tab, exact: true }).click();
    const map = tab === "Heatmap" ? ".heat-board .map-board" : ".review-map[aria-label='Utility map'] .map-board";
    await expect(page.locator(map)).toBeVisible();
    const seen = await watch(page, map);
    await page.waitForTimeout(300);
    const answered = page.waitForResponse(`**/api/games/*/stats/${tab.toLowerCase()}*`);
    release();
    await answered;
    await expect(page.locator(".loading-placeholder")).toHaveCount(0);
    await page.waitForTimeout(300);
    // A pixel either way is the browser rounding a fraction, as on Linux.
    const boxes = (await seen()).map(box => box.split(",").map(Number));
    for (const box of boxes) box.forEach((side, index) => expect(Math.abs(side - boxes[0][index])).toBeLessThanOrEqual(1));
  });
}

test("Settings is above its gear from the first frame it is seen", async ({ page }) => {
  await page.goto(game);
  await roundLoaded(page);
  const gear = (await page.getByRole("button", { name: "Settings", exact: true }).boundingBox())!;
  const seen = await watch(page, "[role=dialog][aria-label=Settings]:not([style*=hidden])");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await page.waitForTimeout(300);
  const boxes = await seen();
  expect(boxes).toHaveLength(1);
  const [, y, , height] = boxes[0].split(",").map(Number);
  expect(y + height).toBeLessThanOrEqual(gear.y);
});

test("with less motion the health ring changes at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(game);
  await roundLoaded(page);
  const ring = page.locator(".review-roster-ring circle[data-health]").first();
  await expect(ring).toBeAttached();
  expect(await ring.evaluate(circle => getComputedStyle(circle).transitionDuration)).toBe("0s");
});

test("the evaluation turns round from where it is, both ways", async ({ page }) => {
  await page.goto(game);
  await roundLoaded(page);
  const evaluation = await openEvaluation(page);
  const panel = evaluationPanel(page);
  const full = evaluation.getByRole("button", { name: "Full page" });
  // Each movement is held where it starts, so what is on screen can be read before and after turning round.
  await page.evaluate(() => {
    const move = Element.prototype.animate;
    Element.prototype.animate = function (...steps) {
      const moving = move.apply(this, steps);
      moving.pause();
      return moving;
    };
  });
  const halfway = () => page.evaluate(() => document.getAnimations().forEach(moving => {
    moving.currentTime = Number(moving.effect!.getTiming().duration) / 2;
  }));
  const where = () => panel.evaluate(element => {
    const page = element.querySelector(".evaluation-page")!;
    return {
      clip: Number(/inset\(\S+ \S+ \S+ ([\d.]+)px\)/.exec(getComputedStyle(element).clipPath)?.[1] ?? 0),
      left: page.getBoundingClientRect().left,
      opacity: Number(getComputedStyle(page).opacity),
    };
  });
  const near = (now: { clip: number; left: number; opacity: number }, before: typeof now) => {
    expect(Math.abs(now.clip - before.clip)).toBeLessThan(2);
    expect(Math.abs(now.left - before.left)).toBeLessThan(2);
    expect(now.opacity).toBeCloseTo(before.opacity, 2);
  };

  await full.click();
  await expect(panel).toHaveAttribute("data-place", "full");
  await halfway();
  const growing = await where();
  expect(growing.clip).toBeGreaterThan(50);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveAttribute("data-place", "shrinking");
  near(await where(), growing);

  await halfway();
  const shrinking = await where();
  expect(shrinking.clip).toBeGreaterThan(growing.clip);
  await full.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toHaveAttribute("data-place", "full");
  near(await where(), shrinking);

  await page.evaluate(() => document.getAnimations().forEach(moving => moving.play()));
  await expect.poll(() => panel.evaluate(element => element.getAnimations().length)).toBe(0);
  expect((await where()).opacity).toBe(1);
});
