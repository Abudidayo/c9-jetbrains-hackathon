import { expect, test } from "@playwright/test";
import { openSettings, roundLoaded } from "./support/roundPlayer";

const game = "/library/games/showmatch.1.ascent?round=7&seconds=47";

test("the review and Stats mark only the selected tab in forced colors", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto(game);
  const review = page.getByRole("tablist", { name: "Game review" });
  const stats = page.getByRole("tablist", { name: "Stats views" });

  for (const [list, names] of [
    [review, ["Replay", "Utility", "Heatmap", "Evaluation", "Ask little homie", "Stats"]],
    [stats, ["Duels", "Economy"]],
  ] as const) {
    for (const name of names) {
      const tab = list.getByRole("tab", { name, exact: true });
      if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      const marks = await list.getByRole("tab").evaluateAll(tabs => tabs
        .filter(button => {
          const line = getComputedStyle(button, "::after");
          return line.content !== "none" && line.borderBottomStyle === "solid"
            && parseFloat(line.borderBottomWidth) >= 2 && line.borderBottomColor !== getComputedStyle(button).backgroundColor
            && line.transform !== "matrix(0, 0, 0, 1, 0, 0)";
        })
        .map(button => button.getAttribute("aria-selected")));
      expect.soft(marks, name).toEqual(["true"]);
    }
  }
});

test("the key on the selected Utility ability has at least 4.5 to 1 contrast", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(game);
  await page.getByRole("tab", { name: "Utility" }).click();
  const selected = page.locator('.utility-ability[aria-pressed="true"]');
  await expect(selected.locator("b")).toBeVisible();
  const contrast = await selected.evaluate(row => {
    const key = row.querySelector("b")!;
    function luminance(rgb: string) {
      const [red, green, blue] = rgb.match(/\d+(\.\d+)?/g)!.map(value => {
        const channel = Number(value) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    }
    const foreground = luminance(getComputedStyle(key).color);
    const background = luminance(getComputedStyle(row).backgroundColor);
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
});

test("the game search and Ask use the same field, and the Heatmap keeps a compact Done button", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/library");
  const search = page.locator(".library-search");
  await expect(search).toBeVisible();
  const outline = await search.evaluate(element => getComputedStyle(element).boxShadow);
  expect(outline).toContain("inset");
  await page.getByRole("button", { name: "Sort and filter" }).click();
  const done = page.getByRole("button", { name: "Done", exact: true });
  const fill = await done.evaluate(element => getComputedStyle(element).backgroundColor);
  const height = (await done.boundingBox())!.height;

  await page.goto(game);
  await page.getByRole("tab", { name: "Ask little homie" }).click();
  const question = page.getByRole("textbox", { name: "Ask a question" });
  await expect(question).toBeVisible();
  expect.soft(await question.evaluate(element => getComputedStyle(element).boxShadow)).toBe(outline);

  await page.getByRole("tab", { name: "Heatmap" }).click();
  await page.getByRole("button", { name: "Select games" }).click();
  await expect(done).toHaveCSS("background-color", fill);
  expect((await done.boundingBox())!.height).toBeLessThan(height);
});

test("in forced colors a switch shows on and off, each team keeps its colour and the note field its frame", async ({ page }) => {
  // Without motion, each look is read once it has settled.
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.goto(game);
  await roundLoaded(page);
  const settings = await openSettings(page);
  const slow = settings.getByRole("switch", { name: "Slow motion" });
  // The knob stands out from its track, and the track is not the same on and off.
  const looks = () => slow.evaluate(button => {
    const track = button.querySelector("i")!;
    const canvas = getComputedStyle(button.closest(".settings-pop")!).backgroundColor;
    const knob = getComputedStyle(track, "::after").backgroundColor;
    const { backgroundColor, boxShadow } = getComputedStyle(track);
    return { track: `${backgroundColor} ${boxShadow}`, knobShows: knob !== backgroundColor,
      edgeShows: backgroundColor !== canvas || boxShadow !== "none" };
  });
  const was = await slow.getAttribute("aria-checked");
  const before = await looks();
  await slow.click();
  await expect(slow).not.toHaveAttribute("aria-checked", was!);
  await expect.poll(async () => (await looks()).track).not.toBe(before.track);
  const after = await looks();
  await slow.click();
  const [off, on] = was === "true" ? [after, before] : [before, after];
  expect({ off, on }).toMatchObject({ off: { knobShows: true, edgeShows: true }, on: { knobShows: true, edgeShows: true } });
  await page.keyboard.press("Escape");

  const write = page.getByRole("button", { name: "Write while you watch" });
  if (await write.getAttribute("aria-pressed") !== "true") await write.click();
  const field = page.locator(".note-bar-field");
  await expect(field).toBeVisible();
  const frame = () => field.evaluate(label => {
    const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(label);
    return { shows: outlineStyle === "solid" && parseFloat(outlineWidth) >= 1
      && outlineColor !== getComputedStyle(label).backgroundColor, outlineColor };
  });
  // Turning the bar on puts the cursor in the field.
  const note = page.getByRole("textbox", { name: /^Note at Round/ });
  await note.blur();
  const resting = await frame();
  expect(resting.shows).toBe(true);
  await note.focus();
  const focused = await frame();
  expect(focused.shows).toBe(true);
  expect(focused.outlineColor).not.toBe(resting.outlineColor);
  await write.click();

  await page.getByRole("tab", { name: "Stats", exact: true }).click();
  await page.getByRole("tab", { name: "Economy", exact: true }).click();
  const samples = page.locator(".economy-key-sample");
  await expect(samples).toHaveCount(2);
  const inks = await samples.evaluateAll(all => all.map(sample => getComputedStyle(sample).backgroundColor));
  expect(inks[0]).not.toBe(inks[1]);
});
