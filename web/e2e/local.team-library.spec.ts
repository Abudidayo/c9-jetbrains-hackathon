import { expect, test, type Page, type Route } from "@playwright/test";
import { signIn } from "./support/session";

const game = "/library/games/ex2-open.1.ascent";
const longName = "Team Liquid Brazil Challengers Academy Development Roster";
const cards = (page: Page) => page.locator("a.game-card");
const matchCard = (page: Page) => page.locator(`a.game-card[href="${game}"]`);
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const api = (path: string) => (url: URL) => url.pathname === `/api/${path}`;

function fetchInvented(route: Route) {
  const request = route.request();
  if (request.method() === "POST") {
    return route.fetch({ postData: { ...request.postDataJSON(), source: "invented" } });
  }
  const url = new URL(request.url());
  url.searchParams.set("source", "invented");
  return route.fetch({ url: url.href });
}

test.beforeEach(async ({ page }) => {
  for (const path of ["teams", "teams/overview", "teams/games", "library/games"]) {
    await page.route(api(path), async (route) => route.fulfill({ response: await fetchInvented(route) }));
  }
  // Give each test its own saved choice and leave other tests' coach work alone.
  await page.route(api("work/my-team"), (route) => route.fulfill({ json: { team_id: "sentinels" } }));
  await signIn(page);
});

test.afterEach(async ({ page }) => page.unrouteAll({ behavior: "wait" }));

test("the saved team reads the same on My team, Library, import results and review", async ({ page }) => {
  for (const path of ["teams", "library/games"]) {
    await page.route(api(path), async (route) => {
      const response = await fetchInvented(route);
      const json = await response.json();
      json.teams = json.teams.filter((team: { name: string }) => team.name !== "Cloud9");
      await route.fulfill({ response, json });
    });
  }
  await page.goto("/my-team");
  const score = await matchCard(page).locator(".game-score").getAttribute("title");
  expect(score).toMatch(/^Rounds won in this game: Sentinels \d+, 100 Thieves \d+$/);
  const result = await matchCard(page).locator(".game-outcome").innerText();

  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(matchCard(page).locator(".game-score")).toHaveAttribute("title", score!);
  await expect(matchCard(page).locator(".game-outcome")).toHaveText(result);

  await matchCard(page).click();
  const review = page.locator(".review-scoreline");
  await expect(review).toContainText("100 Thieves");
  await expect(review.locator('.review-team[title="Sentinels"]')).toHaveAttribute("data-team", "coach");
  await expect(review.locator('.review-team[title="100 Thieves"]')).toHaveAttribute("data-team", "opponent");
  const [, ownScore, opposingScore] = score!.match(/Sentinels (\d+), 100 Thieves (\d+)/)!;
  await expect(review.locator(".review-score")).toContainText(`${opposingScore} - ${ownScore}`);

  await page.goto("/library/add");
  await expect(matchCard(page).locator(".game-score")).toHaveAttribute("title", score!);
  const { game: pickedGame } = await (await page.request.get("/api/games/ex2-open.1.ascent")).json();
  await page.route(api("library/check"), (route) => route.fulfill({
    json: { game: pickedGame, readable: true, already_in_library: true, message: "" },
  }));
  await button(page, "Import a file or folder").click();
  await page.getByLabel("Game file or folder").fill("/invented/practice.json");
  await button(page, "Find games").click();
  const imported = page.getByRole("list", { name: "Games found" }).locator(".game-card");
  await expect(imported.locator(".game-score")).toHaveAttribute("title", score!);
  await expect(imported.locator(".game-outcome")).toHaveText(result);
});

test("Library restores its search, filters and order after Back and refresh", async ({ page }) => {
  await page.goto("/library");
  const search = page.getByRole("searchbox", { name: "Search games" });
  const entries = await page.evaluate(() => history.length);
  await search.pressSequentially("Sentinels");
  await expect(search).toHaveValue("Sentinels");
  await button(page, /^Sort and filter/).click();
  await button(page, /100 Thieves/).click();
  await button(page, "Ascent").click();
  await button(page, "Not started").click();
  await button(page, "Oldest first").click();
  await button(page, "Done").last().click();
  await expect(button(page, "Remove Ascent")).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(entries);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    search: "Sentinels", team: "100 Thieves", evaluation: "Not started", order: "oldest",
  });
  expect(new URL(page.url()).searchParams.get("map")?.toLowerCase()).toBe("ascent");

  await matchCard(page).click();
  await expect(page.locator(".review-scoreline")).toBeVisible();
  await page.goBack();
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(search).toHaveValue("Sentinels");
    await expect(button(page, "Remove 100 Thieves")).toBeVisible();
    await expect(button(page, "Remove Ascent")).toBeVisible();
    await expect(button(page, "Remove Not started")).toBeVisible();
    await expect(button(page, "Remove Oldest first")).toBeVisible();
    await expect(matchCard(page)).toBeVisible();
  }
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page).toHaveURL(/\/library$/);
  await expect(search).toHaveValue("");

  await page.goto("/library?team=Gone+Team&map=Gone+Map&evaluation=bad&order=bad");
  await expect(matchCard(page)).toBeVisible();
  await expect(button(page, "Sort and filter")).toBeVisible();
});

test("a refreshed Library waits for its filtered games instead of showing every game first", async ({ page }) => {
  let answer!: () => void;
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route(api("library/games"), async (route) => {
    if (route.request().postDataJSON().map_name) await held;
    await route.fulfill({ response: await fetchInvented(route) });
  });
  const filtered = page.waitForRequest((request) =>
    api("library/games")(new URL(request.url())) && request.method() === "POST" && Boolean(request.postDataJSON().map_name));
  await page.goto("/library?map=Ascent");
  try {
    await filtered;
    await expect(page.locator(".library-count")).toHaveText("Loading games…");
    await expect(cards(page)).toHaveCount(0);
  } finally {
    answer();
  }
  await expect(matchCard(page)).toBeVisible();
  await expect(button(page, "Remove Ascent")).toBeVisible();
});

test("My team restores Other teams, its filters and order after Back and refresh", async ({ page }) => {
  await page.goto("/my-team");
  await button(page, "Other teams").click();
  await button(page, "100 Thieves").click();
  await expect(page.getByRole("heading", { name: "100 Thieves" })).toBeVisible();
  await button(page, "Sort and filter").click();
  await page.getByRole("group", { name: "Opponent" }).getByRole("button", { name: /^Sentinels/ }).click();
  await button(page, "Ascent").click();
  await button(page, "Won").click();
  await button(page, "Oldest first").click();
  await button(page, "Done").click();
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({
    team: "100 Thieves", opponent: "Sentinels", result: "win", order: "oldest",
  });
  await matchCard(page).click();
  await expect(page.locator(".review-scoreline")).toBeVisible();
  await page.goBack();
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(page.getByRole("heading", { name: "100 Thieves" })).toBeVisible();
    await expect(button(page, "Remove Sentinels")).toBeVisible();
    await expect(button(page, "Remove Ascent")).toBeVisible();
    await expect(button(page, "Remove Won")).toBeVisible();
    await expect(button(page, "Remove Oldest first")).toBeVisible();
    await expect(matchCard(page)).toBeVisible();
  }
  await page.getByRole("link", { name: "My team", exact: true }).click();
  await expect(page).toHaveURL(/\/my-team$/);
  await expect(button(page, "Remove Ascent")).toHaveCount(0);

  await page.goto("/my-team?team=100+Thieves&opponent=Gone+Team&map=Gone+Map&result=bad&order=bad");
  await expect(matchCard(page)).toBeVisible();
  await expect(page.getByRole("list", { name: "Active filters" })).toHaveCount(0);
});

async function failUntilRestored(page: Page, path: string, matches: (url: URL) => boolean = () => true) {
  const request = (url: URL) => api(path)(url) && matches(url);
  await page.route(request, (route) => route.fulfill({ status: 503, json: { detail: "The match service is unavailable." } }));
  return () => page.unroute(request);
}

async function retry(page: Page, restore: () => Promise<void>) {
  const alert = page.getByRole("alert").filter({ hasText: "The match service is unavailable." });
  await expect(alert).toHaveCSS("color", "rgb(255, 107, 107)");
  await restore();
  await button(page, "Try again").click();
}

test("Library retries the first answer and a failed filter without losing choices", async ({ page }) => {
  const restoreFirst = await failUntilRestored(page, "library/games");
  await page.goto("/library?search=Sentinels");
  const title = await page.getByRole("heading", { name: "Library" }).boundingBox();
  const tile = await page.getByRole("link", { name: "Add a game" }).boundingBox();
  expect(tile!.y - title!.y - title!.height).toBeGreaterThanOrEqual(20);
  await retry(page, restoreFirst);
  await expect(matchCard(page)).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search games" });
  await expect(search).toHaveValue("Sentinels");

  const restoreFilter = await failUntilRestored(page, "library/games");
  await button(page, /^Sort and filter/).click();
  await button(page, "Ascent").click();
  await button(page, "Done").last().click();
  await retry(page, restoreFilter);
  await expect(button(page, "Remove Ascent")).toBeVisible();
  await expect(search).toHaveValue("Sentinels");
  await expect(matchCard(page)).toBeVisible();
});

test("My team retries its overview and a failed filter without losing choices", async ({ page }) => {
  const restoreOverview = await failUntilRestored(page, "teams/overview", (url) => url.searchParams.has("include_players"));
  await page.goto("/my-team?team=100+Thieves");
  await retry(page, restoreOverview);
  await expect(matchCard(page)).toBeVisible();

  const restoreFilter = await failUntilRestored(page, "teams/games", (url) => url.searchParams.has("map_name"));
  await button(page, "Sort and filter").click();
  await button(page, "Ascent").click();
  await button(page, "Done").click();
  await retry(page, restoreFilter);
  await expect(button(page, "Remove Ascent")).toBeVisible();
  await expect(matchCard(page)).toBeVisible();
});

test("the long Other teams name keeps its arrow inside the phone switch", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.route(api("teams"), async (route) => {
    const response = await fetchInvented(route);
    const json = await response.json();
    json.teams.find((team: { id: string }) => team.id === "100-thieves").name = longName;
    await route.fulfill({ response, json });
  });
  await page.goto("/my-team");
  await button(page, "Other teams").click();
  await button(page, longName).click();
  const switcher = button(page, `Other teams, ${longName} shown`);
  const strip = page.getByRole("group", { name: "Choose a team" });
  const arrow = await switcher.locator(".my-team-chevron").boundingBox();
  const bounds = await strip.boundingBox();
  expect(arrow!.x + arrow!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
  expect(await strip.evaluate((el) => el.scrollWidth)).toBe(await strip.evaluate((el) => el.clientWidth));
  await expect(switcher.locator(".my-team-button-words")).toHaveCSS("text-overflow", "ellipsis");
  const home = button(page, "Cloud9").locator(".my-team-button-words");
  expect(await home.evaluate((el) => el.scrollWidth)).toBe(await home.evaluate((el) => el.clientWidth));
});

test("Escape returns focus to each finder trigger", async ({ page }) => {
  await page.goto("/library/add");
  await expect(cards(page).first()).toBeVisible();
  for (const choice of ["team", "map", "year"]) {
    const trigger = button(page, new RegExp(`^Choose ${choice},`));
    await trigger.click();
    const option = page.locator(".finder-options button").first();
    await option.focus();
    await option.press("Escape");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
  }
});

test("empty and space-only import paths receive the same red error", async ({ page }) => {
  await page.goto("/library/add");
  await button(page, "Import a file or folder").click();
  const field = page.getByLabel("Game file or folder");
  for (const path of ["", "   "]) {
    await field.fill(path);
    await button(page, "Find games").click();
    const error = page.locator("#game-path-error");
    await expect(error).toHaveText("Enter the full path to a game file or folder.");
    await expect(error).toHaveCSS("color", "rgb(255, 107, 107)");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveCSS("box-shadow", "rgb(255, 107, 107) 0px 0px 0px 1px inset");
  }
});

test("finder search shows no matches and leaves room for its focus ring", async ({ page }) => {
  await page.route(api("teams"), async (route) => {
    const response = await fetchInvented(route);
    const json = await response.json();
    json.teams.push(...Array.from({ length: 13 }, (_, i) => ({
      id: `invented-finder-${i}`, name: `Invented Team ${i}`, missing: {},
    })));
    await route.fulfill({ response, json });
  });
  await page.goto("/library/add");
  await button(page, /^Choose team,/).click();
  const search = page.getByRole("searchbox", { name: "Search teams" });
  await search.fill("zzzzzz");
  await expect(page.getByText("No teams match", { exact: true })).toBeVisible();
  const room = await search.evaluate((el) => {
    const { outlineWidth, outlineOffset } = getComputedStyle(el);
    const container = el.closest(".finder-options")!;
    return {
      required: parseFloat(outlineWidth) + parseFloat(outlineOffset),
      available: el.getBoundingClientRect().left - container.getBoundingClientRect().left,
    };
  });
  expect(room.required).toBeGreaterThan(0);
  expect(room.available).toBeGreaterThanOrEqual(room.required);
});

test("picking the map that is already chosen keeps Add a game's filters", async ({ page }) => {
  await page.goto("/library/add");
  await expect(page.locator("a.game-card").first()).toBeVisible();
  await button(page, /^Sort and filter/).click();
  const events = page.getByRole("group", { name: "Tournament" }).getByRole("button");
  await events.first().click();
  await expect(events.first()).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  const tag = button(page, /^Remove /);
  await expect(tag).toHaveCount(1);
  const map = button(page, /^Choose map,/);
  const chosen = (await map.getAttribute("aria-label"))!.replace("Choose map, ", "");
  await map.click();
  await page.locator(".finder-options").getByRole("button", { name: chosen }).click();
  await expect(map).toHaveAttribute("aria-expanded", "false");
  await expect(tag).toHaveCount(1);
});

test("map tiles keep their pictures in line when one has more to say", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route(api("teams/games"), async (route) => {
    const response = await fetchInvented(route);
    const json = await response.json();
    const [first] = json.games;
    // Invented copies: a map with wins, losses and results not recorded, beside a map with one game.
    const copy = (id: string, map: string, outcome: string | null) => ({ ...first, game: { ...first.game, id, map }, outcome });
    json.games = [
      ...["win", "loss", null].map((outcome, i) => copy(`tile-${i}.1.ascent`, "Ascent", outcome)),
      copy("tile-3.1.bind", "Bind", "win"),
    ];
    await route.fulfill({ response, json });
  });
  await page.goto("/library/add");
  const tiles = page.locator(".finder-tiles button");
  await expect(tiles).toHaveCount(2);
  await expect(tiles.first()).toContainText("1 unknown");
  await tiles.first().scrollIntoViewIfNeeded();
  const edges = await tiles.evaluateAll(buttons => buttons.map(button => {
    const tile = button.getBoundingClientRect();
    const picture = button.querySelector("strong")!.getBoundingClientRect();
    return { above: picture.top - tile.top, width: picture.width - tile.width, height: tile.height };
  }));
  for (const { above, width, height } of edges) {
    expect(Math.abs(above), JSON.stringify(edges)).toBeLessThan(.5);
    expect(Math.abs(width), JSON.stringify(edges)).toBeLessThan(.5);
    expect(height).toBe(edges[0].height);
  }
});
