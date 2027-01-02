import { expect, type Page } from "@playwright/test";
import { openSettings } from "./roundPlayer";

/** The evaluation, once its tab is open. */
export const evaluationPage = (page: Page) => page.getByRole("region", { name: "Evaluation" });

/** The panel that holds the evaluation: beside the map, or over the whole review. */
export const evaluationPanel = (page: Page) => page.locator(".review-evaluation-side");

export async function openEvaluation(page: Page) {
  await page.getByRole("tab", { name: "Evaluation" }).click();
  const evaluation = evaluationPage(page);
  await expect(evaluation.getByRole("textbox", { name: "Title", exact: true })).toBeVisible();
  return evaluation;
}

/** Turns on the note bar from the round player, or from Settings on a phone, and gives back its field. */
export async function turnOnNoteBar(page: Page) {
  const toggle = page.getByRole("button", { name: "Write while you watch" });
  if (await toggle.isVisible()) {
    if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
  } else {
    const turn = (await openSettings(page)).getByRole("switch", { name: "Write while you watch" });
    if (await turn.getAttribute("aria-checked") !== "true") await turn.click();
    await expect(turn).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
  }
  const field = page.getByRole("textbox", { name: /^Note at Round \d+/ });
  await expect(field).toBeVisible();
  return field;
}

/** Whether any part of the page scrolls sideways inside the element. */
export const scrollsSideways = (page: Page, selector: string) => page.locator(selector).first()
  .evaluate(element => element.scrollWidth > element.clientWidth + 1);
