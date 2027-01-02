import { expect, type Page } from "@playwright/test";
import { inspectPage, type PageReading } from "./inspect";
import { wordingProblems } from "./wording";

/** The widths every screen is checked at: small and large phones, tablet, small laptop, desktop and the board. */
export const widths = [320, 390, 768, 1024, 1280, 1640] as const;
export const height = 900;

const fixes: Record<string, string> = {
  "page-scroll": "Find the element wider than the window (often a fixed width, min-width or a long unbroken word) "
    + "and let it shrink or wrap below this width.",
  "off-screen": "Keep it inside the window at this width: let it wrap, move below, or open on the side with room.",
  "clipped-text": "Let the text wrap, give the box room, or end it with an ellipsis and show the full text another "
    + "way (a visible second line, or a title a keyboard user can reach).",
  "overlapping-text": "Give each piece of text its own room at this width: let it wrap, give the box min-width: 0 "
    + "and an ellipsis, or stack the boxes.",
  "broken-word": "Give the box room for its longest word at this width, shorten the label, or end it with an "
    + "ellipsis and show the full text another way.",
  "overlap": "Give both controls their own space at this width, or stack them.",
  "sideways-scroll": "Let what is inside shrink or wrap to the box's width. If the box is built to scroll sideways "
    + "(a long row of chips, a wide table), mark it with data-scrolls-sideways and make that visible to the coach.",
  "squeezed-map": "Give the map a minimum size at this width and let the notes around it take the rest.",
};

async function settle(page: Page) {
  // Two frames for layout and ResizeObserver callbacks, then the fonts.
  // Animations that end (a panel sliding in) are waited for; endless ones (a loading shimmer) are not.
  await page.evaluate(async () => {
    await document.fonts.ready;
    const ending = document.getAnimations().filter((animation) => {
      const { iterations } = animation.effect?.getComputedTiming() ?? {};
      return iterations !== Infinity && animation.playState === "running";
    });
    // A long or restarting animation is not waited for beyond two seconds.
    await Promise.race([
      Promise.all(ending.map((animation) => animation.finished.catch(() => undefined))),
      new Promise((done) => setTimeout(done, 2000)),
    ]);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

export async function readPage(page: Page): Promise<PageReading> {
  await settle(page);
  return page.evaluate(inspectPage);
}

/** Fails the test (softly, so every problem is listed) if the screen has jargon or raw codes. */
export async function expectPlainWords(page: Page, screen: string) {
  const { texts } = await readPage(page);
  const problems = wordingProblems(texts);
  expect.soft(problems.map((problem) => [
    `${screen}: ${problem.rule} in ${problem.where}`,
    `  Text: ${problem.text}`,
    `  Why it fails: ${problem.why}.`,
    `  How to fix: ${problem.fix}`,
  ].join("\n")), `${screen} shows words a coach doesn't use (docs/TESTING.md, "Plain words")`).toEqual([]);
}

/**
 * Checks the screen as it is now at every width, narrowest first, without reloading: the coach resizing the window
 * is part of what is checked. `open` runs first at the narrowest width, so screens that lay out differently when
 * opened small are seen that way too. A screen that only exists from some width on, such as the evaluation's full page,
 * is checked from `from` px up.
 */
export async function sweep(page: Page, screen: string, open: () => Promise<void>, from = 0) {
  const checked = widths.filter((width) => width >= from);
  await page.setViewportSize({ width: checked[0], height });
  await open();
  for (const width of checked) {
    await page.setViewportSize({ width, height });
    const { problems, texts } = await readPage(page);
    expect.soft(problems.map((problem) => [
      `${screen} at ${width}px: ${problem.rule} in ${problem.where}`,
      `  ${problem.detail}`,
      `  How to fix: ${fixes[problem.rule]}`,
    ].join("\n")), `${screen} at ${width}px has layout problems (docs/TESTING.md, "Layout sweep")`).toEqual([]);
    const wording = wordingProblems(texts);
    expect.soft(wording.map((problem) => [
      `${screen} at ${width}px: ${problem.rule} in ${problem.where}`,
      `  Text: ${problem.text}`,
      `  Why it fails: ${problem.why}.`,
      `  How to fix: ${problem.fix}`,
    ].join("\n")), `${screen} at ${width}px shows words a coach doesn't use (docs/TESTING.md, "Plain words")`)
      .toEqual([]);
  }
}
