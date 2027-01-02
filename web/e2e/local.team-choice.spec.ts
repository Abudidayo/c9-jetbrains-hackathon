import { expect, test } from "@playwright/test";
import { signIn } from "./support/session";

const review = "/library/games/ex2-open.1.ascent";

test.afterEach(async ({ context }) => {
  await context.unrouteAll({ behavior: "wait" });
});

test("67: open Library and My team tabs follow the saved team", async ({ page, context }) => {
  let teamId = "sentinels";
  await context.route("**/api/work/my-team", async route => {
    if (route.request().method() === "PUT") {
      teamId = route.request().postDataJSON().team_id;
      await route.fulfill({ status: 204 });
    } else {
      await route.fulfill({ json: { team_id: teamId } });
    }
  });
  await context.route(/\/api\/(?:teams(?:\/overview|\/games)?|library\/games)(?:\?|$)/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    url.searchParams.set("source", "invented");
    const response = await (request.method() === "POST"
      ? route.fetch({ postData: { ...request.postDataJSON(), source: "invented" } }) : route.fetch({ url: url.href }));
    const json = await response.json();
    if (json.teams) json.teams = json.teams.filter((team: { name: string }) => !team.name.startsWith("Cloud9"));
    await route.fulfill({ response, json });
  });

  await signIn(page);
  const library = await context.newPage();
  const home = await context.newPage();
  await library.goto("/library");
  await home.goto("/my-team");
  const result = library.locator(`a.game-card[href="${review}"] .game-outcome`);
  await expect(result).toHaveText(/^(Won|Lost)$/);
  const original = await result.innerText();
  await expect(home.getByRole("heading", { name: "Sentinels" })).toBeVisible();
  await page.getByRole("button", { name: "Other teams", exact: true }).click();
  await page.getByRole("button", { name: "100 Thieves", exact: true }).click();
  await page.getByRole("button", { name: "Make this my team" }).click();
  await expect(page.getByRole("button", { name: "Make this my team" })).toHaveCount(0);
  await expect(result).toHaveText(original === "Won" ? "Lost" : "Won");
  await expect(home.getByRole("heading", { name: "100 Thieves" })).toBeVisible();
});
