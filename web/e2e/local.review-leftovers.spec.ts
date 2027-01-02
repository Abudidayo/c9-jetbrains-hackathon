import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./support/session";

const api = (path: string) => (url: URL) => url.pathname === `/api/${path}`;
const tile = (page: Page) => page.getByRole("link", { name: "Add a game", exact: true });
const cards = (page: Page) => page.locator("a.game-card");
const errorWords = "The match service is unavailable.";
const errorRed = "rgb(255, 107, 107)";

test.beforeEach(async ({ page }) => signIn(page));
test.afterEach(async ({ page }) => page.unrouteAll({ behavior: "wait" }));

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`the Library add tile keeps its height at ${size.width} px`, async ({ page }) => {
    await page.setViewportSize(size);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(api("library/games"), async (route) => {
      await held;
      await route.fulfill({
        response: await route.fetch({ postData: { ...route.request().postDataJSON(), source: "invented" } }),
      });
    });
    await page.goto("/library");
    let loadingHeight: number;
    try {
      await expect(page.getByRole("status").filter({ hasText: "Loading games" })).toBeVisible();
      loadingHeight = (await tile(page).boundingBox())!.height;
    } finally {
      release();
    }
    await expect(cards(page).first()).toBeVisible();
    expect((await tile(page).boundingBox())!.height).toBeCloseTo(loadingHeight, 0);
  });
}

test("Add a game reports browse, check and import errors in red and retries the lists", async ({ page }) => {
  const directory = api("teams");
  const list = api("teams/games");
  const fail = (path: ReturnType<typeof api>) =>
    page.route(path, (route) => route.fulfill({ status: 503, json: { detail: errorWords } }));
  await fail(directory);
  await page.goto("/library/add");
  const message = page.getByRole("alert").filter({ hasText: errorWords });
  await expect(message).toHaveCSS("color", errorRed);
  await page.unroute(directory);
  await page.route(directory, async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("source", "invented");
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  await fail(list);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(message).toHaveCSS("color", errorRed);
  await page.unroute(list);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(message).toBeHidden();

  await page.getByRole("button", { name: "Import a file or folder" }).click();
  await page.getByRole("textbox", { name: "Game file or folder" }).fill("/invented/game.json");
  const check = api("library/check");
  await fail(check);
  await page.getByRole("button", { name: "Find games" }).click();
  await expect(page.locator("#game-path-error")).toHaveCSS("color", errorRed);
  await page.unroute(check);

  const { game } = await (await page.request.get("/api/games/ex2-open.1.ascent")).json();
  await page.route(check, (route) => route.fulfill({
    json: { game, readable: true, already_in_library: false, can_retry: true, message: "" },
  }));
  await page.getByRole("button", { name: "Find games" }).click();
  await fail(api("library/imports"));
  await page.getByRole("button", { name: "Add to Library" }).click();
  await expect(page.getByText(new RegExp(errorWords))).toHaveCSS("color", errorRed);
});

test("a failed game and a failed player list show red errors and retry", async ({ page }) => {
  await page.goto("/library/games/unknown-invented-game");
  const missing = page.getByRole("alert");
  await expect(missing).toHaveCSS("color", errorRed);
  await expect(page.getByRole("button", { name: "Try again" })).toBeHidden();

  const game = api("games/ex2-open.1.ascent");
  await page.route(game, (route) => route.fulfill({ status: 503, json: { detail: errorWords } }));
  await page.goto("/library/games/ex2-open.1.ascent");
  await expect(page.getByRole("alert").filter({ hasText: errorWords })).toHaveCSS("color", errorRed);
  await page.unroute(game);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(".review-scoreline")).toBeVisible();

  await page.route(api("teams"), async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("source", "invented");
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  let failRoster = true;
  await page.route(api("teams/overview"), async (route) => {
    const url = new URL(route.request().url());
    if (failRoster && url.searchParams.get("limit") === "0") {
      await route.fulfill({ status: 503, json: { detail: errorWords } });
      return;
    }
    url.searchParams.set("source", "invented");
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  await page.goto("/my-team");
  const players = page.getByRole("region", { name: "Players" });
  await expect(players.getByRole("alert").filter({ hasText: errorWords })).toHaveCSS("color", errorRed);
  failRoster = false;
  await players.getByRole("button", { name: "Try again" }).click();
  await expect(players.getByRole("list", { name: "Players" })).toBeVisible();
});

for (const list of ["library", "my-team"] as const) {
  test(`history returns to the loaded ${list} rows and the header starts at the top`, async ({ page }) => {
    const library = list === "library";
    await page.setViewportSize(library ? { width: 1440, height: 900 } : { width: 390, height: 844 });
    const endpoint = api(library ? "library/games" : "teams/games");
    for (const path of ["teams", "teams/overview"]) {
      await page.route(api(path), async (route) => {
        const url = new URL(route.request().url());
        url.searchParams.set("source", "invented");
        await route.fulfill({ response: await route.fetch({ url: url.href }) });
      });
    }
    const realId = "ex2-open.1.ascent";
    const total = 30;
    const pageSize = library ? 24 : 12;
    await page.route(endpoint, async (route) => {
      const url = new URL(route.request().url());
      const body = library ? route.request().postDataJSON() : Object.fromEntries(url.searchParams);
      const offset = Number(body.offset ?? 0);
      url.searchParams.set("source", "invented");
      url.searchParams.delete("offset");
      const response = await route.fetch(library
        ? { postData: { ...body, source: "invented", offset: 0 } }
        : { url: url.href });
      const answer = await response.json();
      const row = answer.games[0];
      const games = Array.from({ length: Math.min(pageSize, total - offset) }, (_, i) => ({
        ...row, game: { ...row.game, id: offset + i === total - 1 ? realId : `invented-${offset + i}` },
      }));
      await route.fulfill({ response, json: { ...answer, games, total_games: total, matching_games: total } });
    });
    await page.goto(`/${list}?order=oldest`);
    for (let end = pageSize; end < total; end += pageSize) {
      await cards(page).nth(end - 1).scrollIntoViewIfNeeded();
    }
    const last = cards(page).last();
    await expect(cards(page)).toHaveCount(total);
    await last.scrollIntoViewIfNeeded();
    // Where the card is when it is clicked. On a slow machine the list can still move under it just before.
    await last.evaluate((card) => card.addEventListener("click", () => {
      document.body.dataset.openedAt = String(card.parentElement!.getBoundingClientRect().top);
    }, { once: true }));
    await last.click();
    await expect(page.locator(".review-scoreline")).toBeVisible();
    const y = await page.evaluate(() => Number(document.body.dataset.openedAt));
    for (let visit = 0; visit < 2; visit += 1) {
      await page.evaluate(() => {
        delete document.body.dataset.firstListScroll;
        window.addEventListener("popstate", () => {
          function firstListFrame() {
            if (document.querySelector(".game-card")) document.body.dataset.firstListScroll = String(scrollY);
            else if (location.pathname !== "/library/games/ex2-open.1.ascent") requestAnimationFrame(firstListFrame);
          }
          requestAnimationFrame(firstListFrame);
        }, { once: true });
      });
      await page.goBack();
      await expect(page.getByRole("button", { name: "Remove Oldest first", exact: true })).toBeVisible();
      await expect(cards(page)).toHaveCount(total);
      await expect(last).toBeInViewport();
      await expect.poll(async () => Math.abs(await last.evaluate((card) => card.parentElement!.getBoundingClientRect().top) - y))
        .toBeLessThanOrEqual(2);
      await expect.poll(() => page.evaluate(() => Number(document.body.dataset.firstListScroll ?? 0))).toBeGreaterThan(0);
      if (!visit) {
        await page.goForward();
        await expect(page.locator(".review-scoreline")).toBeVisible();
      }
    }
    await page.getByRole("link", { name: library ? "Library" : "My team", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${list}$`));
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });
}
