import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectRound, roundLoaded } from "./support/roundPlayer";

/**
 * What opens on pointing at something, measured while it is open: it sits inside the window and every word is whole.
 * A control that moves or brightens under the pointer (`transform`, `filter`) becomes the box its own tip is laid out
 * in, so a tip inside it was squeezed to one letter per line (Abudi, 2027-01-01). The screen sweep doesn't hover.
 */
const game = "/library/games/showmatch.1.ascent?round=7&seconds=47";

async function expectReadable(tip: Locator, where: string) {
  await expect(tip, where).toBeVisible();
  const read = await tip.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const split: string[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const word of node.textContent!.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        if (new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1) split.push(word[0]);
      }
    }
    return {
      split,
      inside: box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight,
      box: [box.left, box.top, box.width, box.height].map(Math.round).join(", "),
    };
  });
  expect(read.split, `${where} splits words across lines (${read.box})`).toEqual([]);
  expect(read.inside, `${where} is cut off by the window (${read.box})`).toBe(true);
}

async function openTab(page: Page, name: string) {
  await page.goto(game);
  await roundLoaded(page);
  if (name !== "Replay") await page.getByRole("tab", { name }).click();
}

for (const width of [1440, 768, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("a recent result on My team says its game in whole words, by pointer and by keyboard", async ({ page }) => {
      await page.goto("/my-team");
      const results = page.getByRole("list", { name: "Recent results" }).getByRole("link");
      await expect(results).toHaveCount(2);
      for (const result of await results.all()) {
        for (const point of [() => result.hover(), () => result.focus()]) {
          await point();
          const tip = result.locator(".my-team-result-tip");
          await expectReadable(tip, "The tip of a recent result");
          expect(await tip.innerText()).toBe(await result.getAttribute("aria-label"));
          // One or two lines, never a column.
          expect((await tip.boundingBox())!.height).toBeLessThan(60);
          await page.mouse.move(0, 0);
          await result.blur();
        }
      }
    });

    test("the round player's buttons, the camera and the pencil name themselves", async ({ page }) => {
      await openTab(page, "Replay");
      // A narrow player leaves out the step buttons, so the ones on screen are read.
      for (const button of await page.locator("button.round-player-button:not(.round-player-gear):visible").all()) {
        await button.hover();
        await expectReadable(page.locator(".round-player-tip"), "A round player button");
      }
      for (const button of await page.locator(".ask-dock button:has(.snapshot-tip)").all()) {
        await button.hover();
        await expectReadable(button.locator(".snapshot-tip"), "A tool beside little homie");
      }
    });

    test("a snapshot's note says in whole words, inside the note, why little homie can't write it", async ({ page }) => {
      await openTab(page, "Replay");
      await page.getByRole("button", { name: "Take a snapshot" }).click();
      await page.keyboard.press("Enter");
      const note = page.locator(".snapshot-note");
      const later = note.locator(".snapshot-later");
      await later.hover();
      const tip = later.locator(".snapshot-tip");
      await expectReadable(tip, "Why little homie can't write");
      // The note cuts what runs past its sides.
      const [box, around] = await Promise.all([tip.boundingBox(), note.boundingBox()]);
      expect(box!.x).toBeGreaterThanOrEqual(around!.x);
      expect(box!.x + box!.width).toBeLessThanOrEqual(around!.x + around!.width);
    });

    test("an Economy round and a duel's Watch button say what they are", async ({ page }) => {
      await openTab(page, "Stats");
      await page.locator(".duels-grid .duels-cell").first().click();
      const watch = page.locator(".duels-watch:has(.duels-watch-tip)").first();
      // Its tip opens under it, so the row is brought to the middle of the panel first.
      // The map above can still be coming in and move the row from under the pointer, so point again until it takes.
      await expect(async () => {
        await watch.evaluate((button) => button.scrollIntoView({ block: "center" }));
        await watch.hover();
        await expect(watch.locator(".duels-watch-tip")).toBeVisible({ timeout: 1_000 });
      }).toPass({ timeout: 10_000 });
      await expectReadable(watch.locator(".duels-watch-tip"), "Watch");
      await page.getByRole("tab", { name: "Economy" }).click();
      const columns = page.getByRole("group", { name: "Choose a round on the chart" }).locator(".economy-round");
      for (const column of [columns.first(), columns.last()]) {
        await column.hover();
        await expectReadable(page.locator(".economy-tip"), "An Economy round");
      }
    });
  });
}

test.describe("round details on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  for (const item of ["round result", "guns"]) {
    test(`${item} shows the same detail by tap, hover and keyboard`, async ({ page }) => {
      await page.goto("/library/games/showmatch.1.ascent");
      await roundLoaded(page);
      if (item === "guns") {
        await page.getByRole("tab", { name: "Stats" }).tap();
        await page.getByRole("tab", { name: "Economy" }).tap();
        await page.getByRole("button", { name: /^Round 18\./ }).tap();
      }
      const anchor = page.locator(item === "guns" ? ".economy-gun" : ".review-roster-line").first();
      const words = item === "guns" ? "Phantom, 2,900 credits. Classic, free" : "All of Cloud9 killed";
      const tip = page.getByRole("tooltip").filter({ hasText: words });
      await anchor.tap();
      await expectReadable(tip, item);
      await page.locator(item === "guns" ? ".economy-round-title" : ".review-roster-round h2").tap();
      await expect(tip).toBeHidden();
      await anchor.hover();
      await expectReadable(tip, item);
      await expect(anchor).toHaveCSS("cursor", "default");
      await page.keyboard.press("Escape");
      await expect(tip).toBeHidden();
      await page.mouse.move(0, 0);
      await anchor.focus();
      await expectReadable(tip, item);
      if (item === "guns") await page.getByRole("button", { name: /^Round 19\./ }).tap();
      else await page.keyboard.press("]");
      await expectRound(page, item === "guns" ? 19 : 2);
      await expect(tip).toBeHidden();
      // The keyboard keeps its place, so the next detail is a key away.
      if (item !== "guns") await expect(anchor).toBeFocused();
    });
  }
});
