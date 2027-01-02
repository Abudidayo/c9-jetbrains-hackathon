import { expect, test } from "@playwright/test";
import { drawingTools } from "./support/roundPlayer";
import { bounds, frame, openReview, picture } from "./support/reviewTools";

test.use({ reducedMotion: "reduce" });

test("a marker keeps the label typed in its picker", async ({ page }) => {
  await openReview(page);
  const marker = drawingTools(page).getByRole("button", { name: "Marker" });
  const picker = page.getByRole("dialog", { name: "Markers" });
  const surface = await bounds(page.getByRole("group", { name: "Drawing area" }));
  const place = (x: number) => page.mouse.click(surface.x + surface.width * x, surface.y + surface.height * .5);
  await marker.click();
  await picker.getByRole("textbox", { name: "Marker label" }).fill("Watch flank");
  await picker.getByRole("button", { name: "Flag" }).click();
  await place(.35);
  await picture(page, "24-marker");
  await expect(frame(page).getByText("Watch flank", { exact: true })).toBeVisible();

  // The label stays for this marker until another kind is chosen.
  await marker.click();
  await expect(picker.getByRole("textbox", { name: "Marker label" })).toHaveValue("Watch flank");
  await picker.getByRole("button", { name: "Spike" }).click();
  await place(.65);
  await expect(frame(page).getByText("Spike", { exact: true })).toBeVisible();
});

test("all drawing tools fit inside the map in short windows", async ({ page }) => {
  await openReview(page, 390, 520);
  await picture(page, "25-rail");
  for (const [width, height] of [[390, 520], [320, 600], [320, 500], [760, 501], [761, 500], [1024, 500], [1440, 900], [1920, 500]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => {
      const map = await bounds(frame(page));
      return drawingTools(page).getByRole("button").evaluateAll((buttons, { y, height }) =>
        buttons.every(button => {
          const box = button.getBoundingClientRect();
          return box.top >= y && box.bottom <= y + height;
        }), map);
    }, { message: `the full rail fits at ${width} x ${height}` }).toBe(true);
  }
});

test("the erase area fills with the neutral accent while a drawing is over it", async ({ page }) => {
  await openReview(page);
  const tools = drawingTools(page);
  const surface = await bounds(page.getByRole("group", { name: "Drawing area" }));
  await tools.getByRole("button", { name: "Text" }).click();
  await page.mouse.click(surface.x + surface.width * .5, surface.y + surface.height * .4);
  await page.getByRole("textbox", { name: "Map text" }).fill("Watch flank");
  await page.keyboard.press("Enter");
  await tools.getByRole("button", { name: "Move" }).click();
  const text = await bounds(frame(page).getByText("Watch flank", { exact: true }));
  await page.mouse.move(text.x + text.width / 2, text.y + text.height / 2);
  await page.mouse.down();
  await page.mouse.move(text.x - 30, text.y + 30, { steps: 6 });
  const erase = page.getByText("Drop to erase", { exact: true });
  await expect(erase).toBeVisible();
  const box = await bounds(erase);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const target = page.locator(".draw-erase");
  await expect(target).toHaveAttribute("data-over", "true");
  await picture(page, "42-erase");
  const accent = await target.evaluate(element => {
    const sample = document.createElement("span");
    sample.style.color = "var(--color-accent)";
    element.append(sample);
    const colour = getComputedStyle(sample).color;
    sample.remove();
    return colour;
  });
  await expect(target).toHaveCSS("background-color", accent);
  await page.mouse.up();
});

test("a drawing can start under the hint beside the tools", async ({ page }) => {
  // Narrow enough for the hint to lie over the map.
  await openReview(page, 900, 900);
  const tools = drawingTools(page);
  const surface = await bounds(page.getByRole("group", { name: "Drawing area" }));
  const clickOn = async (words: string) => {
    const box = await bounds(page.getByText(words, { exact: true }));
    const x = box.x + box.width * .8;
    expect(x).toBeGreaterThan(surface.x);
    await page.mouse.click(x, box.y + box.height / 2);
  };
  await tools.getByRole("button", { name: "Marker" }).click();
  await page.getByRole("dialog", { name: "Markers" }).getByRole("button", { name: "Vision" }).click();
  await expect(tools.getByRole("button", { name: "Undo" })).toBeDisabled();
  await clickOn("Click where they stand, or drag the way they look");
  await expect(tools.getByRole("button", { name: "Undo" })).toBeEnabled();
  await tools.getByRole("button", { name: "Text" }).click();
  await clickOn("Click the map to type");
  // The box to type in still takes its own clicks.
  const words = page.getByRole("textbox", { name: "Map text" });
  await words.click();
  await words.fill("Watch flank");
  await page.keyboard.press("Enter");
  await expect(frame(page).getByText("Watch flank", { exact: true })).toBeVisible();
});
