import { expect, test, type Page, type Route } from "@playwright/test";
import { signIn } from "./support/session";

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });

/** Every answer of the service fails from now on, until the returned function is called. */
async function serviceDown(page: Page) {
  const all = (url: URL) => url.pathname.startsWith("/api/");
  const away = (route: Route) => route.fulfill({ status: 503, json: { detail: "The service is away." } });
  await page.route(all, away);
  return () => page.unroute(all, away);
}

/** The checks' collection is invented, and the app asks for that by name only here. */
async function useInvented(page: Page) {
  for (const path of ["teams", "teams/games", "library/games"]) {
    await page.route((url) => url.pathname === `/api/${path}`, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "POST") {
        await route.fulfill({ response: await route.fetch({ postData: { ...request.postDataJSON(), source: "invented" } }) });
      } else {
        url.searchParams.set("source", "invented");
        await route.fulfill({ response: await route.fetch({ url: url.href }) });
      }
    });
  }
}

test.beforeEach(async ({ page }) => {
  await useInvented(page);
  await signIn(page);
});

test.afterEach(async ({ page }) => page.unrouteAll({ behavior: "wait" }));

test("Try again on a game brings its team colours too", async ({ page }) => {
  await page.goto("/library");
  const card = page.locator('a[href*="/library/games/"]').first();
  await expect(card).toBeVisible();
  const back = await serviceDown(page);
  await card.click();
  await expect(button(page, "Try again")).toBeVisible();
  await back();
  await button(page, "Try again").click();
  await expect(page.getByRole("tab", { name: "Replay", exact: true })).toBeVisible();
  await expect(page.getByText("Team colours didn't load")).toHaveCount(0);
});

test("Try again on Add a game brings the cards' evaluations too", async ({ page }) => {
  await page.goto("/library");
  await expect(page.getByRole("link", { name: "Add a game", exact: true })).toBeVisible();
  const back = await serviceDown(page);
  await page.getByRole("link", { name: "Add a game", exact: true }).click();
  await expect(button(page, "Try again")).toBeVisible();
  await back();
  await button(page, "Try again").click();
  await expect(page.locator("a.game-card").first()).toBeVisible();
  await expect(page.getByText("Status unavailable")).toHaveCount(0);
});

test("a failed sign-out is said in red", async ({ page }) => {
  await page.goto("/library");
  await page.route("**/api/auth/sign-out", (route) => route.fulfill({ status: 503, json: { detail: "The service is away." } }));
  await button(page, "Sign out").click();
  const error = page.getByRole("banner").getByRole("alert");
  await expect(error).toBeVisible();
  const red = await error.evaluate((item) => {
    const probe = document.createElement("i");
    probe.style.color = "var(--color-error)";
    item.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  await expect(error).toHaveCSS("color", red);
});
