import { expect, test, type Page } from "@playwright/test";
import { expectRound } from "./support/roundPlayer";
import { coach, signIn } from "./support/session";

const game = "/library/games/practice.1.ascent";
const roundTwo = `${game}?round=2`;
const denied = { status: 401, json: { detail: "Sign in to use Team Scouter." } };

async function submitSignIn(page: Page) {
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.getByLabel("Email").fill(coach.email);
  await page.getByLabel("Password").fill(coach.password);
  await page.locator("form").getByRole("button", { name: "Sign in" }).click();
}

test("signing in opens a protected game link and its round", async ({ page }) => {
  await page.goto(roundTwo);
  await submitSignIn(page);
  await expect(page).toHaveURL(roundTwo);
  await expectRound(page, 2);
});

test("signing back in after a 401 restores the open game without adding a history entry", async ({ page }) => {
  await signIn(page);
  await page.goto(roundTwo);
  await expectRound(page, 2);

  await page.route("**/api/games/practice.1.ascent/rounds/1", (route) => route.fulfill(denied), { times: 1 });
  await page.getByRole("button", { name: "Previous round" }).click();
  await submitSignIn(page);
  await expect(page).toHaveURL(roundTwo);
  await expectRound(page, 2);
  await page.goBack();
  await expect(page).toHaveURL("/my-team");
});

test("signing out closes both tabs and keeps the other tab's unsaved evaluation", async ({ context, page }) => {
  const draft = "Invented practice evaluation";
  await context.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError"); } });
  });
  await signIn(page);
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page).toHaveURL("/library");

  const other = await context.newPage();
  await other.route("**/api/work/games/practice.1.ascent/evaluation", (route) => {
    // The draft never reaches the service in this test.
    if (route.request().method() === "PUT") return route.fulfill({ status: 500 });
    return route.fulfill({ status: 404, json: { detail: "No saved work here yet." } });
  });
  await other.goto(roundTwo);
  await other.getByRole("tab", { name: "Evaluation" }).click();
  const title = other.getByRole("textbox", { name: "Title", exact: true });
  await title.fill(draft);
  await expect(other.getByText(/^Not saved\./)).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(other).toHaveURL("/sign-in");
  await expect(other.getByRole("button", { name: "Sign out" })).toHaveCount(0);

  await submitSignIn(other);
  await expect(other).toHaveURL(roundTwo);
  await other.getByRole("tab", { name: "Evaluation" }).click();
  await expect(title).toHaveValue(draft);

  // Signed in again in the other tab, this one is too, at My team as its own button signed it out.
  await expect(page).toHaveURL("/my-team");
  await expect(page.getByRole("banner").getByRole("button", { name: "Sign out" })).toBeVisible();
});

test("choosing Sign out after the session has already ended starts the next sign-in at My team", async ({ page }) => {
  await signIn(page);
  await page.goto(roundTwo);
  await page.route("**/api/auth/sign-out", (route) => route.fulfill(denied));
  await page.getByRole("button", { name: "Sign out" }).click();
  await submitSignIn(page);
  await expect(page).toHaveURL("/my-team");
});

test("sign-in and sign-out still work when channels and storage are blocked", async ({ page }) => {
  await page.addInitScript(() => {
    for (const feature of ["BroadcastChannel", "localStorage"]) {
      Object.defineProperty(window, feature, { get() { throw new DOMException("Blocked", "SecurityError"); } });
    }
  });
  await signIn(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/sign-in");
  await submitSignIn(page);
  await expect(page).toHaveURL("/my-team");
});

test("70: the first HTML has sharing details and each route keeps one title", async ({ page }) => {
  const html = await (await page.request.get("/")).text();
  expect(html).toContain("<title>Team Scouter</title>");
  // A browser's translation would leave old words on screen as React changes them.
  expect(html).toContain('<html lang="en" translate="no">');
  expect(html).toContain('<meta name="google" content="notranslate" />');
  expect(html).toMatch(/name="description" content="Review any pro game\."/);
  expect(html).toMatch(/property="og:title" content="Team Scouter"/);
  expect(html).toMatch(/property="og:description" content="Review any pro game\."/);
  expect(html).toMatch(/property="og:type" content="website"/);

  async function expectTitle(title: string) {
    await expect(page).toHaveTitle(`${title} | Team Scouter`);
    await expect(page.locator("head > title")).toHaveCount(1);
  }
  await page.goto("/sign-in");
  await expectTitle("Sign in");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expectTitle("Create account");
  await signIn(page);
  await expectTitle("My team");
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expectTitle("Library");
  await page.getByRole("link", { name: "Add a game" }).click();
  await expectTitle("Add a game");
  await page.goto(game);
  await expectTitle("Cloud9 vs Team Liquid - Ascent");
  await page.goto("/invented-missing-page");
  await expectTitle("Page not found");
});
