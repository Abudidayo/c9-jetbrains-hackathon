import { expect, test, type Page } from "@playwright/test";
import { inspectPage } from "./support/inspect";
import { wordingProblems } from "./support/wording";

/**
 * The screen checks themselves, on small pages that rebuild bugs Junie found in review. Each check must fail on the bug
 * it is there to catch, and pass once it is fixed, or the sweep proves nothing.
 */
async function rulesBroken(page: Page, width: number, html: string) {
  await page.setViewportSize({ width, height: 600 });
  await page.setContent(`<!doctype html><style>
    body { margin: 0; font: 16px/1.4 sans-serif; }
    button { font: inherit; padding: 4px; }
  </style><body>${html}</body>`);
  const { problems } = await page.evaluate(inspectPage);
  return problems.map((problem) => problem.rule);
}

test.describe("layout rules catch past findings", () => {
  test("PR #71 F440: a fixed 344px box on a 320px screen puts Send off-screen", async ({ page }) => {
    const bug = `<div style="display:flex;width:344px"><textarea style="flex:1"></textarea><button>Send</button></div>`;
    expect(await rulesBroken(page, 320, bug)).toEqual(expect.arrayContaining(["page-scroll", "off-screen"]));
    const fixed = `<div style="display:flex;max-width:344px"><textarea style="flex:1;min-width:0"></textarea><button>Send</button></div>`;
    expect(await rulesBroken(page, 320, fixed)).toEqual([]);
  });

  test("PR #52 F274: round chips squeezed below their width overlap each other", async ({ page }) => {
    const chips = Array.from({ length: 12 }, (_, i) => `<button style="width:40px;flex:none">${i + 1}</button>`).join("");
    const bug = `<div style="display:flex;width:300px">${chips.replaceAll("flex:none", "flex:none;margin-right:-20px")}</div>`;
    expect(await rulesBroken(page, 800, bug)).toContain("overlap");
    const fixed = `<div data-scrolls-sideways style="display:flex;gap:2px;width:300px;overflow-x:auto">${chips}</div>`;
    expect(await rulesBroken(page, 800, fixed)).toEqual([]);
  });

  test("PR #55 F306: the round count spills into the next link", async ({ page }) => {
    const bug = `<div style="display:flex;width:300px"><span style="width:120px;white-space:nowrap">Ascent, 1 Jan 2026, 24 rounds</span><a href="#">My team</a></div>`;
    expect(await rulesBroken(page, 800, bug)).toContain("overlapping-text");
    const fixed = `<div style="display:flex;flex-wrap:wrap;width:300px"><span>Ascent, 1 Jan 2026, 24 rounds</span><a href="#">My team</a></div>`;
    expect(await rulesBroken(page, 800, fixed)).toEqual([]);
  });

  test("PR #66 F397: 'Whole round' is wider than its segment and runs across the divider", async ({ page }) => {
    const seg = (style: string) => `<div style="display:flex;width:150px">${["Whole round", "Before plant", "After plant"]
      .map((label) => `<button style="flex:1;min-width:0;${style}">${label}</button>`).join("")}</div>`;
    expect(await rulesBroken(page, 800, seg("white-space:nowrap"))).toContain("overlapping-text");
    expect(await rulesBroken(page, 800, seg("overflow-wrap:anywhere"))).toContain("broken-word");
    expect(await rulesBroken(page, 800, seg("white-space:nowrap;overflow:hidden;text-overflow:ellipsis"))).toEqual([]);
  });

  test("PR #66 F402: a team name cut off without an ellipsis", async ({ page }) => {
    const bug = `<div style="width:90px;overflow:hidden;white-space:nowrap"><b>North Academy</b></div>`;
    expect(await rulesBroken(page, 800, bug)).toContain("clipped-text");
    const fixed = `<div style="width:90px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis" title="North Academy">North Academy</div>`;
    expect(await rulesBroken(page, 800, fixed)).toEqual([]);
  });

  test("PR #66 F395: the Buy levels card is wider than the Stats pane, hidden until scrolled sideways", async ({ page }) => {
    const bug = `<section style="width:300px;height:200px;overflow-y:auto"><div style="width:420px">Buy levels: full buy from 17,500</div></section>`;
    expect(await rulesBroken(page, 800, bug)).toContain("sideways-scroll");
    const fixed = `<section style="width:300px;height:200px;overflow-y:auto"><div>Buy levels: full buy from 17,500</div></section>`;
    expect(await rulesBroken(page, 800, fixed)).toEqual([]);
  });

  test("PR #30 F072: two players at the same spot cover each other on the map", async ({ page }) => {
    const player = (name: string, x: number) =>
      `<button aria-label="${name}" style="position:absolute;left:${x}px;top:100px;width:36px;height:36px;border-radius:50%"></button>`;
    expect(await rulesBroken(page, 800, `<div style="position:relative;height:300px">${player("Kite", 100)}${player("Fern", 104)}</div>`))
      .toContain("overlap");
    expect(await rulesBroken(page, 800, `<div style="position:relative;height:300px">${player("Kite", 100)}${player("Fern", 140)}</div>`))
      .toEqual([]);
  });

  test("PR #30 F074: two area names at the same spot are drawn over each other", async ({ page }) => {
    const label = (name: string, y: number) => `<text x="100" y="${y}" font-size="14">${name}</text>`;
    expect(await rulesBroken(page, 800, `<svg width="300" height="300">${label("B Club", 100)}${label("Mid Shops", 102)}</svg>`))
      .toContain("overlapping-text");
    expect(await rulesBroken(page, 800, `<svg width="300" height="300">${label("B Club", 100)}${label("Mid Shops", 130)}</svg>`))
      .toEqual([]);
  });

  test("the round map squeezed to a sliver under its notes (found by this sweep at 320px)", async ({ page }) => {
    const map = (height: number) => `<section class="review-map"><svg class="map-board" width="320" height="${height}"></svg></section>`;
    expect(await rulesBroken(page, 320, map(47))).toContain("squeezed-map");
    expect(await rulesBroken(page, 320, map(320))).toEqual([]);
  });
});

test.describe("wording rules catch past findings", () => {
  const caught = (text: string) => wordingProblems([{ where: "test", text }]).map((problem) => problem.rule);

  for (const [finding, text, rule] of [
    ["PR #48 F249", "Side: SIDE_UNSPECIFIED", "raw code"],
    ["PR #48 F248", "North won, timeExpired", "camelCase event name"],
    ["PR #46 F210", "The match service request failed (HTTP 500)", "HTTP status"],
    ["PR #56 F312", "Could not save: HTTP 422", "HTTP status"],
    ["PR #53 F291", "Agent 569fdd95-4d10-43ab-ca70-79becc718b46", "ID"],
    ["PR #30 F078", "Run npm run fetch:assets to install the map pictures.", "developer command"],
    ["PR #30 F080", "No timed player observations were recorded for this round.", "data jargon"],
    ["PR #46 F207", "Choose an indexed game folder.", "data jargon"],
    ["leaked value", "Kills: undefined", "programming value"],
    ["leaked value", "K/D NaN", "programming value"],
    ["leaked value", "[object Object]", "programming value"],
  ] as const) {
    test(`${finding}: "${text}"`, () => {
      expect(caught(text)).toContain(rule);
    });
  }

  for (const text of [
    "Side unknown", "North won, time ran out", "Could not reach the local match service. Check that it is running.",
    "Cloud9 1 - 1 Team Liquid", "Positions are known only when something happened", "Rounds won", "K/D unavailable",
    "Team Scouter was created under Riot Games' \"Legal Jibber Jabber\" policy",
  ]) {
    test(`plain words pass: "${text}"`, () => {
      expect(caught(text)).toEqual([]);
    });
  }
});
