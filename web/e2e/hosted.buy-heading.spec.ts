import { expect, test, type Locator, type Page } from "@playwright/test";
import type { components } from "../src/api/schema";
import { roundChip } from "./support/roundPlayer";
import { openReview } from "./support/reviewTools";

test.use({ hasTouch: true, isMobile: true, reducedMotion: "reduce" });

async function openBuys(page: Page, round: number) {
  await (await roundChip(page, round)).tap();
  const card = page.getByRole("region", { name: `Round ${round} player loadouts` });
  await expect(card.locator(".round-buy-value")).toHaveCount(2);
  return card;
}

async function titleGap(card: Locator) {
  return card.locator(".round-buy-head").evaluate(head => {
    const bar = head.getBoundingClientRect();
    const title = head.querySelector(".round-buy-title")!.getBoundingClientRect();
    const left = head.querySelectorAll('.round-buy-team[data-side="left"] :is(.round-buy-kind, .round-buy-value)');
    const right = head.querySelectorAll('.round-buy-team[data-side="right"] :is(.round-buy-kind, .round-buy-value)');
    const beside = Math.min(
      ...[...left].map(part => title.left - part.getBoundingClientRect().right),
      ...[...right].map(part => part.getBoundingClientRect().left - title.right),
    );
    const below = Math.min(...[...left, ...right].map(part => bar.bottom - part.getBoundingClientRect().bottom));
    return { beside, below };
  });
}

for (const width of [390, 360]) {
  test(`both pistol buys leave room for the title at ${width}px`, async ({ page }) => {
    await openReview(page, width, 844);
    const card = await openBuys(page, 1);
    await expect(card.locator(".round-buy-kind")).toHaveText(["Pistol round", "Pistol round"]);
    await expect(card.locator(".round-buy-title")).toContainText("At barrier drop");
    const folder = process.env.FINGER_FIX_SHOTS;
    const phase = process.env.FINGER_FIX_PHASE;
    if (folder && phase) await page.screenshot({ path: `${folder}/finger-64-buy-heading-${width}-${phase}.png`, animations: "disabled" });
    const { beside, below } = await titleGap(card);
    expect(beside).toBeGreaterThanOrEqual(4);
    expect(below).toBeGreaterThanOrEqual(1);
  });

  test(`every buy pair with five-digit loadouts fits the heading at ${width}px`, async ({ page }) => {
    const kinds = ["pistol", "half buy", "full buy"] as const;
    const pairs = kinds.flatMap(left => kinds.map(right => [left, right] as const));
    await page.route("**/api/games/*/stats/economy", async route => {
      const response = await route.fetch();
      const economy: components["schemas"]["Economy"] = await response.json();
      const teams = [...new Set(economy.buys?.map(buy => buy.team_id))];
      const buys = economy.buys?.map(buy => {
        const pair = pairs[buy.round_number - 1];
        if (!pair) return buy;
        return { ...buy, kind: pair[teams.indexOf(buy.team_id)], loadout_value: 25_600 };
      });
      await route.fulfill({ response, json: { ...economy, buys } });
    });
    await openReview(page, width, 844);
    for (const [index, pair] of pairs.entries()) {
      await test.step(pair.join(" / "), async () => {
        const card = await openBuys(page, index + 1);
        await expect(card.locator(".round-buy-value")).toHaveText(["25,600", "25,600"]);
        const { beside, below } = await titleGap(card);
        expect.soft(beside).toBeGreaterThanOrEqual(4);
        expect.soft(below).toBeGreaterThanOrEqual(1);
      });
    }
  });
}
