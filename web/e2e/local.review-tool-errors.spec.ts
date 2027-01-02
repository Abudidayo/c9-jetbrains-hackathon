import { expect, test } from "@playwright/test";
import { drawingTools, roundLoaded } from "./support/roundPlayer";
import { signIn } from "./support/session";

import { picture } from "./support/reviewTools";

test("Ask and drawing save failures use the shared error style", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.route("**/api/games/*/ask", route =>
    route.fulfill({ status: 503, json: { detail: "Little homie's model stopped." } }));
  await page.route("**/api/work/games/*/drawings", route => route.request().method() === "PUT"
    ? route.fulfill({ status: 503, json: { detail: "Could not save the drawing." } })
    : route.continue());
  await page.goto("/library/games/practice.1.ascent");
  await roundLoaded(page);
  const tools = drawingTools(page);
  const surface = (await page.getByRole("group", { name: "Drawing area" }).boundingBox())!;
  await tools.getByRole("button", { name: "Pen" }).click();
  await page.mouse.move(surface.x + surface.width * .5, surface.y + surface.height * .4);
  await page.mouse.down();
  await page.mouse.move(surface.x + surface.width * .6, surface.y + surface.height * .5, { steps: 5 });
  await page.mouse.up();
  const drawingError = page.getByRole("alert").filter({ hasText: "Drawings not saved" });
  await expect(drawingError).toBeVisible();
  await picture(page, "28-drawing");

  await page.getByRole("button", { name: "Ask little homie" }).click();
  const field = page.getByRole("textbox", { name: "Ask a question" });
  await field.fill("How do they hold A on defense?");
  await field.press("Enter");
  const askError = page.getByRole("alert").filter({ hasText: "Little homie's model stopped." });
  await expect(askError).toBeVisible();
  await picture(page, "28-ask");

  await expect(drawingError).toHaveClass("form-error");
  await expect(askError).toHaveClass("form-error");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill("Where do they hold?");
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
});
