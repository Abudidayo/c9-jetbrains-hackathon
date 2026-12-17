import { expect, type Page } from "@playwright/test";

/** The one invented coach the stand-in for Auth0 in `e2e/local_service.py` signs in. */
export const coach = { email: "coach@example.test", password: "invented password" };

export async function signIn(page: Page) {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(coach.email);
  await page.getByLabel("Password").fill(coach.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
  await expect(page).not.toHaveURL(/sign-in/);
}
