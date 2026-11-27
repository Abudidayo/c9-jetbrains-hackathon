import { expect, test } from "@playwright/test";
import { MAP_IMAGE_HOST, fakeMapImages, watchExternalHosts } from "./fakeMapImage";

test("loads the synthetic sample match into the shell", async ({ page, baseURL }) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  const externalHosts = watchExternalHosts(page, baseURL);
  const { requested } = await fakeMapImages(page);

  await page.goto("/");

  await expect(page.getByTestId("match-map")).toHaveText("Ascent");
  await expect(page.getByTestId("match-teams")).toContainText("Team Alpha");
  await expect(page.getByTestId("match-teams")).toContainText("Team Beta");
  await expect(page.getByTestId("match-rounds")).toHaveText("3 rounds");
  await expect(page.getByTestId("synthetic-badge")).toHaveText("Synthetic sample");

  await expect(page.getByRole("navigation", { name: "Tools" })).toBeVisible();
  await expect(page.getByRole("main", { name: "Board" })).toBeVisible();
  await expect(page.getByTestId("board-stage")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Notes" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Timeline" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toHaveText(
    'Motif Scout was created under Riot Games\' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.',
  );

  await page.getByRole("tab", { name: "Feedback" }).click();
  await expect(page.getByRole("tabpanel", { name: "Feedback" })).toBeVisible();

  // The map art arrives, and its host is the only external one the app talks to.
  await expect(page.getByTestId("map-loading")).toHaveCount(0);
  expect(requested.length).toBeGreaterThan(0);
  expect(new Set(externalHosts)).toEqual(new Set([MAP_IMAGE_HOST]));
  expect(consoleErrors).toEqual([]);
});
