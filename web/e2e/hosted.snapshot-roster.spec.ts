import { expect, test } from "@playwright/test";
import { pickRound } from "./support/roundPlayer";

test("a roster snapshot keeps the Replay's ability states and gives the picture room at both edges", async ({ page }) => {
  await page.setViewportSize({ width: 1640, height: 1000 });
  await page.goto("/library/games/showmatch.1.ascent");
  await pickRound(page, 13);
  const slider = page.getByRole("slider", { name: "Time in round" });
  await expect(slider).toBeEnabled();
  await slider.fill("49");

  const ultimate = page.getByRole("list", { name: "Abilities of Marlo" })
    .getByRole("listitem", { name: /^Viper's Pit,/ }).locator(".review-ability-icon + b");
  await expect(ultimate).toHaveText(/^\d+\/9$/);
  const points = await ultimate.textContent();
  await page.getByRole("button", { name: "Snapshot: Cloud9 players", exact: true }).click();
  await page.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("tab", { name: "Evaluation" }).click();

  const picture = page.locator(".evaluation-snapshot-picture");
  const roster = picture.locator(".review-roster-team");
  await expect(roster).toBeVisible();
  const outer = (await picture.boundingBox())!;
  const inner = (await roster.boundingBox())!;
  expect.soft(inner.x - outer.x).toBeGreaterThanOrEqual(12);
  expect.soft(outer.x + outer.width - inner.x - inner.width).toBeGreaterThanOrEqual(12);
  const savedUltimate = roster.locator('[aria-label="Abilities of Marlo"] [data-ultimate] .review-ability-icon + b');
  await expect(savedUltimate).toHaveText(points!);
});

for (const [width, height] of [[1440, 900], [1024, 900], [768, 1024], [390, 844]]) {
  test(`every count of a team's snapshot fits the evaluation at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/library/games/showmatch.1.ascent");
    // A round where someone has their ultimate ready, as that is the widest count.
    await pickRound(page, 13);
    const ready = page.locator(".review-roster-team").getByText("Ready");
    await expect(page.locator(".review-roster-player")).toHaveCount(10);
    await expect(ready.first()).toBeVisible();
    for (const team of ["Cloud9", "Sentinels"]) {
      await page.getByRole("button", { name: `Snapshot: ${team} players`, exact: true }).click();
      await page.getByRole("button", { name: "Save to Evaluation" }).click();
      await expect(page.getByRole("dialog")).toBeHidden();
    }
    await page.getByRole("tab", { name: "Evaluation" }).click();
    const pictures = page.locator(".evaluation-snapshot-picture");
    await expect(pictures.locator(".review-roster-player")).toHaveCount(10);
    await expect(pictures.getByText("Ready").first()).toBeVisible();
    const over = await pictures.locator(".snapshot-scroll").evaluateAll((boxes) => boxes.map((box) => box.scrollWidth - box.clientWidth));
    expect(over).toEqual([0, 0]);
    for (const picture of await pictures.all()) {
      const edge = (await picture.boundingBox())!;
      for (const count of await picture.locator("[data-ultimate]").all()) {
        const place = (await count.boundingBox())!;
        expect(edge.x + edge.width - place.x - place.width).toBeGreaterThanOrEqual(8);
      }
    }
    if (process.env.ROSTER_SHOTS) await page.screenshot({ path: `${process.env.ROSTER_SHOTS}/roster-${width}.png` });
  });
}

test("the note field is in sight when a roster snapshot opens with little room", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/library/games/showmatch.1.ascent");
  const shutter = page.getByRole("button", { name: "Snapshot: Sentinels players", exact: true });
  await shutter.scrollIntoViewIfNeeded();
  await shutter.click();
  const note = page.getByRole("dialog");
  const field = note.getByRole("textbox", { name: "Note" });
  await expect(field).toBeFocused();
  const scrolled = await page.evaluate(() => window.scrollY);
  // In sight above the buttons, which stay at the foot of the pop-up.
  await expect.poll(async () => {
    const box = (await field.boundingBox())!;
    const pop = (await note.boundingBox())!;
    const save = (await note.getByRole("button", { name: "Save to Evaluation" }).boundingBox())!;
    return box.y >= pop.y && box.y + box.height <= save.y;
  }).toBe(true);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
});

test("the note field stays in sight while the coach types and the picture arrives late", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/library/games/showmatch.1.ascent");
  await expect(page.locator(".review-roster-player").first()).toBeVisible();
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/games/*/rounds/1", async (route) => { await ready; await route.continue(); });
  await page.getByRole("button", { name: "Snapshot: Sentinels players", exact: true }).click();
  const note = page.getByRole("dialog");
  const field = note.getByRole("textbox", { name: "Note" });
  await expect(field).toBeFocused();
  await page.keyboard.type("Watch this lineup.");
  const shown = () => note.evaluate((box) => {
    const field = box.querySelector("textarea")!.getBoundingClientRect();
    return Math.min(field.bottom, box.querySelector(".snapshot-note-foot")!.getBoundingClientRect().top)
      - Math.max(field.top, box.getBoundingClientRect().top);
  });
  expect(await shown()).toBeGreaterThan(60);
  release();
  await expect(note.locator(".review-roster-player")).toHaveCount(5);
  await expect.poll(shown).toBeGreaterThan(60);

  // A coach who scrolls up to the picture stays there, also when the window changes.
  await note.evaluate((box) => { box.scrollTop = 0; });
  await expect.poll(shown).toBeLessThan(24);
  await page.setViewportSize({ width: 390, height: 820 });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await note.evaluate((box) => box.scrollTop)).toBe(0);
});

for (const [width, height] of [[390, 600], [320, 500], [667, 375]]) {
  test(`a snapshot of the whole map has room for a note at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/library/games/showmatch.1.ascent");
    await expect(page.locator(".review-roster-player").first()).toBeAttached();
    await page.getByRole("button", { name: "Take a snapshot" }).click();
    await page.keyboard.press("Enter");
    const note = page.getByRole("dialog");
    await expect(note.getByRole("textbox", { name: "Note" })).toBeFocused();
    await expect.poll(() => note.evaluate((box) => {
      const [outer, field, foot] = [box, box.querySelector("textarea")!, box.querySelector(".snapshot-note-foot")!]
        .map((element) => element.getBoundingClientRect());
      const save = box.querySelector(".is-primary")!.getBoundingClientRect();
      return { wide: field.width > 200, field: Math.min(field.bottom, foot.top) - Math.max(field.top, outer.top) > 40,
        save: save.left >= outer.left && save.right <= outer.right && save.bottom <= window.innerHeight };
    })).toEqual({ wide: true, field: true, save: true });
  });
}
