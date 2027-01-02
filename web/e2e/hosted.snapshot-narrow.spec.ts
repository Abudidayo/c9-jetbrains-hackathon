import { expect, test, type Page } from "@playwright/test";
import { longNames, useLongNames } from "./support/longNames";
import { coach } from "./support/session";

/** Takes a part of the Stats tab whole with the camera, and saves it. */
async function take(page: Page, part: ReturnType<Page["locator"]>) {
  await page.getByRole("button", { name: "Take a snapshot" }).click();
  await part.click();
  await page.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

for (const [width, height] of [[1024, 850], [768, 850]]) {
  test(`a saved Duels table and buy keep their players' names beside the map at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/library/games/showmatch.1.ascent?round=7");
    await page.getByRole("tab", { name: "Stats" }).click();
    await take(page, page.locator(".duels-sub").first());
    await page.getByRole("tab", { name: "Economy" }).click();
    await take(page, page.getByRole("region", { name: "Cloud9 bought, round 7" }).locator(".economy-team-head"));
    await page.getByRole("tab", { name: "Evaluation" }).click();
    await page.evaluate(() => document.fonts.ready);

    const pictures = page.locator(".evaluation-snapshot-picture");
    const rows = pictures.locator("[data-kind=duels_table] tbody .duels-player b");
    await expect(rows).toHaveCount(5);
    const buys = pictures.locator("[data-kind=economy_team] .economy-player > span");
    await expect(buys).toHaveCount(5);
    // Every name has room to read, not cut to a letter or to nothing.
    for (const names of [rows, buys]) {
      const widths = await names.evaluateAll((all) => all.map((name) => Math.min(name.clientWidth, name.scrollWidth)));
      expect(Math.min(...widths)).toBeGreaterThanOrEqual(20);
    }
    // The coach's team's name over the rows sits on one line.
    const team = pictures.locator("[data-kind=duels_table] .duels-team-head[data-team=coach] .review-team");
    expect(await team.evaluate((name) => name.getBoundingClientRect().height)).toBeLessThan(24);
    // The saved buy keeps its team's colour, as the live block does (D-027).
    const colour = await pictures.locator("[data-kind=economy_team] .review-team").first()
      .evaluate((name) => getComputedStyle(name).color);
    expect(colour).toBe("rgb(19, 235, 201)");
  });
}

for (const [width, height] of [[1440, 900], [1024, 768]]) {
  test(`a saved duel cuts a long name short before the score at ${width}x${height}`, async ({ page }) => {
    await useLongNames(page);
    await page.setViewportSize({ width, height });
    await page.goto("/library/games/showmatch.1.ascent");
    await page.getByRole("tab", { name: "Stats" }).click();
    const long = longNames.Kite;
    await page.locator(`.duels-grid tbody th[title^="${long}"]`).locator("xpath=..").locator(".duels-cell").first().click();
    await take(page, page.locator(".duels-fights").first());
    await page.getByRole("tab", { name: "Evaluation" }).click();
    await page.evaluate(() => document.fonts.ready);

    const head = page.locator(".evaluation-snapshot-picture .duel-card-head").first();
    await expect(head).toBeVisible();
    const [coach, score, opponent] = await head.evaluate((row) =>
      [row.children[0].querySelector("b")!, row.children[1], row.children[2].querySelector("b")!].map((part) => {
        // Where the letters are drawn: past the box of a name too long for it, unless the box cuts it.
        const range = document.createRange();
        range.selectNodeContents(part);
        const letters = range.getBoundingClientRect();
        const box = part.getBoundingClientRect();
        const clips = getComputedStyle(part).overflowX !== "visible";
        return {
          left: clips ? Math.max(letters.left, box.left) : letters.left,
          right: clips ? Math.min(letters.right, box.right) : letters.right,
          cut: part.scrollWidth > part.clientWidth,
        };
      }));
    expect(coach.right).toBeLessThanOrEqual(score.left);
    expect(score.right).toBeLessThanOrEqual(opponent.left);
    // A name cut short ends with dots, and says itself in full on hover.
    const name = head.locator(".duels-player").first();
    await expect(name).toHaveAttribute("title", new RegExp(`^${long}, `));
    // An ordinary name is whole.
    expect(opponent.cut).toBe(false);
    if (coach.cut) expect(await name.locator("b").evaluate((b) => getComputedStyle(b).textOverflow)).toBe("ellipsis");
  });
}

/** Opens the sample game as someone's shared game, with the service played here: its saved work and its live room. */
async function openShared(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem("scouter:signed-in", "1"));
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: { name: "Practice Coach", email: coach.email } }));
  await page.route(/\/api\/rooms$/, (route) => route.fulfill({
    json: [{ id: "room-1", game_id: "showmatch.1.ascent", role: "edit", owner: "Ann", members: [], grant: "invented" }],
  }));
  await page.route("**/api/rooms/room-1/ticket", (route) => route.fulfill({ json: { ticket: "ticket-1", url: null } }));
  const saved: Record<string, { content: unknown[]; version: number } | undefined> = {};
  await page.route(/\/api\/rooms\/room-1\/(drawings|evaluation)$/, async (route) => {
    const kind = route.request().url().split("/").at(-1)!;
    if (route.request().method() === "PUT") {
      const version = (saved[kind]?.version ?? 0) + 1;
      saved[kind] = { content: route.request().postDataJSON().content, version };
      return route.fulfill({ status: 204, headers: { ETag: `"${version}"` } });
    }
    const work = saved[kind];
    if (!work) return route.fulfill({ status: 404, json: { detail: "No saved work here yet." } });
    return route.fulfill({
      json: { schema_version: 2, updated_at: "2030-01-01T00:00:00Z", content: work.content },
      headers: { ETag: `"${work.version}"` },
    });
  });
  await page.routeWebSocket(/\/api\/live$/, (route) => route.onMessage((data) => {
    const message = JSON.parse(String(data)) as { type: string };
    if (message.type === "hello") route.send(JSON.stringify({ type: "welcome", you: "me", name: "Alex", role: "edit", people: [] }));
    if (message.type === "ping") route.send(JSON.stringify({ type: "pong" }));
  }));
  await page.goto("/library/games/showmatch.1.ascent?room=room-1&round=7");
}

test("a saved Duels table in a shared game is as wide beside the map as in the coach's own at 1024x850", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 850 });
  await openShared(page);
  await page.getByRole("tab", { name: "Stats" }).click();
  await take(page, page.locator(".duels-sub").first());
  await page.getByRole("tab", { name: "Evaluation" }).click();
  await page.evaluate(() => document.fonts.ready);

  const block = page.locator(".evaluation-block[data-kind=snapshot]").first();
  await expect(block.locator("> .evaluation-beside")).toHaveCount(1);
  // The picture fills the block between its two margins, as it does with no one beside it.
  const [left, picture, right] = await block.evaluate((element) => {
    const [first, , last] = getComputedStyle(element).gridTemplateColumns.split(" ").map(parseFloat);
    return [first, element.querySelector(".evaluation-snapshot-picture")!.getBoundingClientRect().width, last];
  });
  expect(right).toBe(left);
  expect(picture).toBeGreaterThan(240);
  // Every score has room to read.
  const scores = block.locator(".evaluation-snapshot-picture tbody td");
  const cut = await scores.evaluateAll((all) => all.filter((score) => score.scrollWidth > score.clientWidth + 1).length);
  expect(cut).toBe(0);
});

test("a saved players picture without recorded health keeps each player's name whole beside the map at 1024x850", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 850 });
  await page.goto("/library/games/practice.1.ascent");
  const camera = page.getByRole("button", { name: /^Snapshot: .* players$/ }).first();
  await camera.click();
  await page.getByRole("button", { name: "Save to Evaluation" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("tab", { name: "Evaluation" }).click();
  await page.evaluate(() => document.fonts.ready);

  const picture = page.locator(".evaluation-snapshot-picture [data-kind=round_team]");
  await expect(picture.locator(".review-roster-health[data-unknown]").first()).toBeVisible();
  const names = picture.locator(".review-roster-identity strong");
  const cut = await names.evaluateAll((all) => all.filter((name) => name.scrollWidth > name.clientWidth).map((name) => name.textContent));
  expect(cut).toEqual([]);
});
