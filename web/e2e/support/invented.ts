import type { Page } from "@playwright/test";

/** The checks' collection is invented, and the app asks for that by name only here. */
export async function useInvented(page: Page) {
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
