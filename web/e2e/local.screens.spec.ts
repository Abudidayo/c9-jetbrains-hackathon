import { expect, test } from "@playwright/test";
import { openImport } from "./support/addGame";
import { serviceRequest } from "./support/longNames";
import { coach, signIn } from "./support/session";
import { expectPlainWords, sweep } from "./support/sweep";

/**
 * The coach's own app (local mode, signed in through the stand-in for Auth0 in `local_service.py`): the screens the
 * hosted sample doesn't have, and its error states (docs/TESTING.md, "Layout sweep" and "Plain words").
 */
test("Sign in", async ({ page }) => {
  await sweep(page, "Sign in", async () => {
    await page.goto("/");
    await expect(page.getByLabel("Email")).toBeVisible();
  });
});

test("Sign in, wrong password", async ({ page }) => {
  await sweep(page, "Sign in, wrong password", async () => {
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(coach.email);
    await page.getByLabel("Password").fill("not the password");
    await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
    await expect(page.getByRole("alert")).toBeVisible();
  });
});

test("Sign in, wrong password, in red on the words and both fields until the coach types", async ({ page }) => {
  await page.goto("/sign-in");
  const email = page.getByLabel("Email");
  const password = page.getByLabel("Password");
  await email.fill(coach.email);
  await password.fill("not the password");
  await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
  const alert = page.getByRole("alert");
  await expect(alert).toHaveText("Wrong email or password.");
  const red = "rgb(255, 107, 107)";
  await expect(alert).toHaveCSS("color", red);
  // A small warning sign sits before the words.
  expect(await alert.evaluate((element) => getComputedStyle(element, "::before").backgroundColor)).toBe(red);
  for (const field of [email, password]) {
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveCSS("box-shadow", `${red} 0px 0px 0px 1px inset`);
  }
  await password.fill("again");
  await expect(password).not.toHaveAttribute("aria-invalid");
  await expect(email).toHaveAttribute("aria-invalid", "true");
});

test("Sign in, service down", async ({ page }) => {
  await page.route(serviceRequest, (route) => route.abort("connectionrefused"));
  await sweep(page, "Sign in, service down", async () => {
    await page.goto("/");
    await expect(page.getByText(/local match service/i).first()).toBeVisible();
  });
});

test.describe("signed in", () => {
  test.beforeEach(async ({ page }) => signIn(page));

  test("My team", async ({ page }) => {
    await sweep(page, "My team (local)", async () => {
      await page.goto("/my-team");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
    });
  });

  test("Library", async ({ page }) => {
    await sweep(page, "Library (local)", async () => {
      await page.goto("/library");
      await page.getByText("1 game couldn't be read").click();
      await expect(page.getByText("The recorded final score could not be read.")).toBeVisible();
    });
  });

  test("Add a game", async ({ page }) => {
    await sweep(page, "Add a game", async () => {
      await page.goto("/library/add");
      await expect(page.getByRole("heading", { name: "Add a game" })).toBeVisible();
      await page.waitForLoadState("networkidle");
    });
  });

  test("Add a game, a path that doesn't exist", async ({ page }) => {
    await (await openImport(page)).fill("/no/such/folder");
    await page.getByRole("button", { name: "Find games" }).click();
    await expect(page.locator("#game-path-error")).toHaveText("The selected file or folder could not be found.");
    await expectPlainWords(page, "Add a game, missing path");
  });

  test("Add a game, a plain-text failure from the proxy (PR #46)", async ({ page }) => {
    await page.route("**/api/library/check", (route) => route.fulfill({
      status: 500, contentType: "text/plain", body: "Internal Server Error",
    }));
    await (await openImport(page)).fill("/some/folder");
    await page.getByRole("button", { name: "Find games" }).click();
    await expect(page.locator("#game-path-error")).toBeVisible();
    await expectPlainWords(page, "Add a game, proxy failure");
  });

  test("a game that doesn't exist", async ({ page }) => {
    await sweep(page, "Review of a missing game (local)", async () => {
      await page.goto("/library/games/not-a-game");
      await expect(page.getByText("Game not found.")).toBeVisible();
    });
  });
});
