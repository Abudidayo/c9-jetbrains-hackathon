import { expect, test, type Locator, type Page } from "@playwright/test";
import type { components } from "../src/api/schema";

const game = "/library/games/showmatch.1.ascent";
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const round = (page: Page, number: number) => page.locator(`.economy-round[data-round="${number}"]`);
const phone = { width: 390, height: 844 };

async function showEconomy(page: Page, path = game) {
  await page.goto(path);
  await tab(page, "Stats").click();
  await tab(page, "Economy").click();
  await expect(page.locator(".economy-chart")).toBeVisible();
}

async function atBottom(target: Locator) {
  await target.evaluate((node) => {
    node.scrollIntoView({ block: "end", inline: "nearest" });
    window.scrollBy(0, node.getBoundingClientRect().bottom - innerHeight);
  });
}

async function entirelyOnScreen(locator: Locator) {
  await expect(locator).toBeVisible();
  await expect.poll(() => locator.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return box.top >= 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  })).toBe(true);
}

async function openPicker(page: Page) {
  await page.goto(game);
  await tab(page, "Heatmap").click();
  await page.getByRole("button", { name: "Select games" }).click();
  const dialog = page.getByRole("dialog", { name: /Games in the heat map/ });
  await expect(dialog.getByRole("checkbox").nth(1)).toBeVisible();
  return dialog;
}

test("the Watch tip fits at the bottom of a phone", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto(game);
  await tab(page, "Stats").click();
  await page.locator(".duels-cell:not([disabled])").first().click();
  const watch = page.locator(".duels-watch:has(.duels-watch-tip)").last();
  const tip = watch.locator(".duels-watch-tip");
  // While the map draws the fights, the page can still scroll from under the pointer, which closes the tip again.
  await expect(async () => {
    await atBottom(watch);
    await watch.hover();
    await expect(tip).toBeVisible({ timeout: 500 });
    await expect(tip).toBeInViewport({ ratio: 1, timeout: 500 });
  }).toPass();
});

test("Tab stays in Select games and Escape returns focus to its button", async ({ page }) => {
  const dialog = await openPicker(page);
  const done = dialog.getByRole("button", { name: "Done" });
  await done.focus();
  await page.keyboard.press("Tab");
  await expect(dialog.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Shift+Tab");
  await expect(done).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Select games" })).toBeFocused();
});

test("Select games stays in view when the window shrinks", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const dialog = await openPicker(page);
  await page.setViewportSize({ width: 390, height: 600 });
  await entirelyOnScreen(dialog);
  await expect(dialog.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
});

test("Select games uses the cards' words and the lineup note on a phone", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.route("**/api/games", async (route) => {
    const response = await route.fetch();
    const listing: { games: components["schemas"]["Game"][] } = await response.json();
    const other = listing.games.find((item) => item.id === "practice.1.ascent")!;
    other.started_at = null;
    other.teams.find((team) => team.id === "blue")!.rounds_won = 0;
    listing.games.push({ ...other, id: "practice.1.bind", map: "Bind" });
    await route.fulfill({ response, json: listing });
  });
  await page.route("**/api/teams/lineups?*", (route) => {
    const five = ["Jett", "Omen", "Sova", "Cypher", "Raze"];
    return route.fulfill({ json: { "showmatch.1.ascent": five, "practice.1.ascent": five } });
  });
  const dialog = await openPicker(page);
  await expect(dialog.getByText("Invented game", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(/^(Same five|\d+ different)$/).first()).toBeVisible();
  await expect(dialog.getByText("Won", { exact: true }).first()).toBeVisible();
  await expect(dialog.getByText("Lost", { exact: true }).first()).toBeVisible();
  await expect(dialog.getByText("Date unavailable", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: /Other maps/ }).click();
  await expect(dialog.getByText("Bind", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Invented|Heat is only combined/)).toHaveCount(0);
});

test("reduced motion stops the Buy levels card transition", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await showEconomy(page);
  await page.getByRole("button", { name: "Full buy: what it means" }).hover();
  const card = page.getByRole("region", { name: "Buy levels" });
  await expect(card).toHaveCSS("transition-duration", "0s");
});

test("the Economy tip fits at the bottom of a phone", async ({ page }) => {
  await page.setViewportSize(phone);
  await showEconomy(page);
  await atBottom(page.locator(".economy-chart"));
  await round(page, 13).hover();
  await entirelyOnScreen(page.locator(".economy-tip"));
});

test("Escape dismisses the Economy tip without moving focus or choosing a round", async ({ page }) => {
  await showEconomy(page, game + "?round=7");
  await round(page, 12).focus();
  await page.keyboard.press("Tab");
  await expect(round(page, 13)).toBeFocused();
  await expect(page.locator(".economy-tip")).toContainText("Round 13");
  await page.keyboard.press("Escape");
  await expect(page.locator(".economy-tip")).toBeHidden();
  await expect(round(page, 13)).toBeFocused();
  await expect(round(page, 7)).toHaveAttribute("aria-pressed", "true");
});

for (const [path, chosen, last] of [[game, 21, 22], ["/library/games/practice.1.ascent", 1, 2]] as const) {
  test(`the Economy axis fits both rounds ${chosen} and ${last} where there is room`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await showEconomy(page, path);
    await round(page, chosen).click();
    for (const number of [chosen, last]) {
      await expect(round(page, number).locator(".economy-round-number")).toBeVisible();
    }
  });
}

test("the Economy axis keeps the chosen number where two labels would overlap", async ({ page }) => {
  await showEconomy(page, game + "?round=21");
  const chart = page.locator(".economy-chart");
  await chart.evaluate((node) => { node.style.width = "130px"; });
  await expect(round(page, 21).locator(".economy-round-number")).toBeVisible();
  await expect(round(page, 22).locator(".economy-round-number")).toBeHidden();
  await chart.evaluate((node) => { node.style.removeProperty("width"); });
  await expect(round(page, 22).locator(".economy-round-number")).toBeVisible();
});

test("the faces of Utility marks open their own casts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(game);
  await tab(page, "Utility").click();
  const marks = page.locator(".utility-mark");
  await expect(marks.first()).toBeVisible();
  const blocked = await marks.evaluateAll((nodes) => nodes.flatMap((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    const hit = document.elementFromPoint(x + width / 2, y + height / 2)?.closest("button");
    return hit !== node ? [node.getAttribute("aria-label")] : [];
  }));
  expect(blocked).toEqual([]);
  const stack = page.locator(".utility-mark[aria-expanded]").first();
  const count = Number(await stack.locator(".utility-mark-count").textContent());
  const box = (await stack.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const list = page.locator(".utility-uses");
  await expect(list.getByRole("button")).toHaveCount(count);
  await expect(list.getByRole("button").first()).toHaveAccessibleName(/round \d+,.+\. Watch in the Replay/);
});

test("a Utility mark's list of uses shows each one in whole words", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(game);
  await tab(page, "Utility").click();
  const stacks = page.locator(".utility-mark[aria-expanded]");
  await expect(stacks.first()).toBeVisible();
  const cut: string[] = [];
  for (const stack of await stacks.all()) {
    await stack.click();
    const rows = page.locator(".utility-uses button");
    await expect(rows.first()).toBeVisible();
    cut.push(...await rows.evaluateAll(nodes => nodes
      .filter(node => node.scrollWidth > node.clientWidth)
      .map(node => node.textContent!)));
    await page.keyboard.press("Escape");
    await expect(rows).toHaveCount(0);
  }
  expect(cut).toEqual([]);
});

const failures = [
  { name: "Duels", endpoint: /\/api\/games\/[^/]+\/stats\/duels$/, loaded: ".duels-cell" },
  { name: "Economy", endpoint: /\/api\/games\/[^/]+\/stats\/economy$/, loaded: ".economy-chart" },
  { name: "Heatmap", endpoint: /\/api\/games\/[^/]+\/stats\/heatmap(\?|$)/, loaded: ".heat-mini" },
  { name: "Utility", endpoint: /\/api\/games\/[^/]+\/stats\/utility(\?|$)/, loaded: ".utility-ability" },
  { name: "games", endpoint: /\/api\/games$/, loaded: ".heat-games input:not([disabled])" },
  { name: "lineups", endpoint: /\/api\/teams\/lineups\?/, loaded: ".heat-game-agents > *" },
];

for (const { name, endpoint, loaded } of failures) {
  test(`a failed ${name} request shows a red error and can be retried`, async ({ page }) => {
    await page.route(endpoint, (route) => route.fulfill({ status: 503, json: { detail: "Temporary outage" } }));
    await page.goto(game);
    if (name === "Economy" || name === "Duels") {
      await tab(page, "Stats").click();
      if (name === "Economy") await tab(page, name).click();
    } else if (name === "games" || name === "lineups") {
      await tab(page, "Heatmap").click();
      await page.getByRole("button", { name: "Select games" }).click();
    } else {
      await tab(page, name).click();
    }
    const error = page.getByRole("alert").filter({ hasText: "Temporary outage" });
    await expect(error).toBeVisible();
    await expect(error).toHaveCSS("color", "rgb(255, 107, 107)");
    await page.unroute(endpoint);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(error).toBeHidden();
    await expect(page.locator(loaded).first()).toBeVisible();
  });
}

test("a failed Stats map round can be retried on the same round", async ({ page }) => {
  const endpoint = "**/api/games/showmatch.1.ascent/rounds/7";
  await page.route(endpoint, (route) => route.fulfill({ status: 503, json: { detail: "Temporary outage" } }));
  await showEconomy(page, game + "?round=7");
  const map = page.getByRole("region", { name: "Stats map" });
  const error = map.getByRole("alert").filter({ hasText: "Temporary outage" });
  await expect(error).toHaveCSS("color", "rgb(255, 107, 107)");
  const retry = map.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible({ timeout: 2_000 });
  await page.unroute(endpoint);
  await retry.click();
  await expect(error).toBeHidden();
  await expect(map.locator(".stats-kill-face").first()).toBeVisible();
  await expect(round(page, 7)).toHaveAttribute("aria-pressed", "true");
});
