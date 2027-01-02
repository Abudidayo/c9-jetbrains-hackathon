import { expect, test } from "@playwright/test";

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
