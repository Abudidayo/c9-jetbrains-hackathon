import { expect, test } from "@playwright/test";

test("loads the synthetic sample match into the shell", async ({ page, baseURL }) => {
  const consoleErrors: string[] = [];
  const foreignRequests: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  page.on("request", (request) => {
    if (!request.url().startsWith(baseURL ?? "") && !request.url().startsWith("data:")) {
      foreignRequests.push(request.url());
    }
  });

  await page.goto("/");

  await expect(page.getByTestId("match-map")).toHaveText("Ascent");
  await expect(page.getByTestId("match-teams")).toContainText("Team Alpha");
  await expect(page.getByTestId("match-teams")).toContainText("Team Beta");
  await expect(page.getByTestId("match-rounds")).toHaveText("3 rounds");
  await expect(page.getByTestId("synthetic-badge")).toHaveText("Synthetic sample");

  await expect(page.getByRole("navigation", { name: "Tools" })).toBeVisible();
  await expect(page.getByRole("main", { name: "Board" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Notes" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Timeline" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toHaveText(
    'Motif Scout was created under Riot Games\' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.',
  );

  await page.getByRole("tab", { name: "Feedback" }).click();
  await expect(page.getByRole("tabpanel", { name: "Feedback" })).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(foreignRequests).toEqual([]);
});
