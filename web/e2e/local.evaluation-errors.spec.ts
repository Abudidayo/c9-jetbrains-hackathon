import { expect, test } from "@playwright/test";
import { signIn } from "./support/session";

const evaluationPath = "**/api/work/games/*/evaluation";
const red = "rgb(255, 107, 107)";

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await page.goto("/library/games/practice.1.ascent");
});

test("evaluation save errors and the field over the limit are red", async ({ page }) => {
  await page.route(evaluationPath, (route) => route.request().method() === "PUT"
    ? route.abort("connectionrefused")
    : route.fulfill({ status: 404, json: { detail: "No saved work here yet." } }));
  await page.getByRole("tab", { name: "Evaluation" }).click();
  const evaluation = page.getByRole("region", { name: "Evaluation" });
  const title = evaluation.getByRole("textbox", { name: "Title", exact: true });
  await title.fill("First push");
  await expect(evaluation.getByText(/^Not saved\./)).toHaveCSS("color", red);
  await title.fill("A".repeat(20_001));
  await expect(evaluation.getByText(/^Too long to save:/)).toHaveCSS("color", red);
  await expect(title).toHaveAttribute("aria-invalid", "true");
  await expect(title).toHaveCSS("box-shadow", `${red} 0px 0px 0px 1px inset`);
});

test("evaluation load errors are red in the document and the snapshot note", async ({ page }) => {
  await page.route(evaluationPath, (route) => route.abort("connectionrefused"));
  await page.getByRole("tab", { name: "Evaluation" }).click();
  await expect(page.getByText("Your evaluation didn't open")).toHaveCSS("color", red);
  await page.getByRole("tab", { name: "Replay" }).click();
  await page.getByRole("button", { name: /^Snapshot: .* players$/ }).first().click();
  await expect(page.getByRole("dialog").getByText("Evaluation didn't open", { exact: true })).toHaveCSS("color", red);
});

test("snapshot save errors and the note over the limit are red", async ({ page }) => {
  await page.route(evaluationPath, (route) => route.request().method() === "PUT"
    ? route.abort("connectionrefused")
    : route.fulfill({ status: 404, json: { detail: "No saved work here yet." } }));
  await page.getByRole("button", { name: /^Snapshot: .* players$/ }).first().click();
  const dialog = page.getByRole("dialog");
  const note = dialog.getByRole("textbox", { name: "Note" });
  await note.fill("First push");
  await dialog.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(dialog.getByRole("alert")).toHaveCSS("color", red);
  await note.fill("A".repeat(20_001));
  await dialog.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/Not saved: a text is over/);
  await expect(note).toHaveAttribute("aria-invalid", "true");
  await expect(note).toHaveCSS("box-shadow", `${red} 0px 0px 0px 1px inset`);
});

test("a snapshot picture that fails to load shows its error in red", async ({ page }) => {
  await page.route("**/api/games/*/rounds/1", (route) => route.abort("connectionrefused"));
  await page.route(evaluationPath, (route) => route.fulfill({
    headers: { ETag: '"fixture"' },
    json: {
      schema_version: 1,
      updated_at: "2027-01-01T12:00:00Z",
      status: "In progress",
      content: {
        title: "First push",
        blocks: [{
          kind: "snapshot", id: "roster", title: "Roster", note: "",
          view: { kind: "round_team", round_number: 1, seconds: 25, team_id: "blue" },
        }],
      },
    },
  }));
  await page.getByRole("tab", { name: "Evaluation" }).click();
  await expect(page.getByText(/^Couldn't load the round\./)).toHaveCSS("color", red);
});

test("a failed save's line leaves the title of a long evaluation clear", async ({ page }) => {
  const blocks = Array.from({ length: 40 }, (_, index) => ({ kind: "text", id: `t${index}`, text: `Invented note ${index + 1}.` }));
  await page.route(evaluationPath, (route) => route.request().method() === "PUT"
    ? route.fulfill({ status: 503, json: { detail: "The saved work could not be written." } })
    : route.fulfill({
      headers: { ETag: '"fixture"' },
      json: { schema_version: 1, updated_at: "2027-01-01T12:00:00Z", status: "In progress", content: { title: "First push", blocks } },
    }));
  await page.getByRole("tab", { name: "Evaluation" }).click();
  const evaluation = page.getByRole("region", { name: "Evaluation" });
  const title = evaluation.getByRole("textbox", { name: "Title", exact: true });
  await title.fill("First push, again");
  const failed = evaluation.locator(".evaluation-saved.is-failed");
  await expect(failed).toBeVisible();
  for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 600 }]) {
    await page.setViewportSize(size);
    await expect(async () => {
      const [line, field] = [(await failed.boundingBox())!, (await title.boundingBox())!];
      expect(line.y + line.height, `${size.width} wide`).toBeLessThanOrEqual(field.y);
    }).toPass();
    if (process.env.E2E_TOGETHER_SHOTS) await page.screenshot({ path: `${process.env.E2E_TOGETHER_SHOTS}/evaluation-failed-${size.width}.png` });
  }
});
