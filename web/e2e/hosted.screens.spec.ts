import { expect, test, type Page } from "@playwright/test";
import { useFullGame } from "./support/fullGame";
import { serviceRequest, useLongNames } from "./support/longNames";
import { openRounds, openSettings, roundLoaded } from "./support/roundPlayer";
import { evaluationPanel, openEvaluation, turnOnNoteBar } from "./support/evaluation";
import { expectPlainWords, sweep } from "./support/sweep";

/**
 * Every screen of the hosted sample, at every width, with the invented names and with very long ones
 * (docs/TESTING.md, "Layout sweep" and "Plain words").
 */
const game = "/library/games/practice.1.ascent";

// Let pending sample responses finish before Playwright closes their page.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "wait" });
});

async function openReview(page: Page) {
  await page.goto(game);
  await expect(page.getByRole("tab", { name: "Replay" })).toBeVisible();
  // The round's timeline has arrived when its events are marked on the round player.
  await roundLoaded(page);
}

async function openTab(page: Page, tab: "Utility" | "Stats" | "Heatmap") {
  await openReview(page);
  await page.getByRole("tab", { name: tab }).click();
  await expect(page.getByRole("tabpanel", { name: tab })).toBeVisible();
}

const screens: [string, (page: Page) => Promise<void>][] = [
  ["Library", async (page) => {
    await page.goto("/library");
    // The practice drill and the full match.
    await expect(page.getByRole("list", { name: "Games" }).getByRole("link")).toHaveCount(2);
  }],
  ["My team", async (page) => {
    await page.goto("/my-team");
    // With the long names there is no Cloud9 to open on, so My team asks for the coach's team instead.
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
  }],
  ["Replay", openReview],
  ["Utility", async (page) => {
    await openTab(page, "Utility");
    await page.waitForLoadState("networkidle");
    // One side at a time: Attack or Defense, never both.
    await expect(page.getByRole("group", { name: "Side" }).getByRole("button")).toHaveText(["Attack", "Defense"]);
  }],
  ["Stats - Duels", async (page) => {
    await openTab(page, "Stats");
    await expect(page.getByRole("table").first()).toBeVisible();
  }],
  ["Stats - Economy", async (page) => {
    await openTab(page, "Stats");
    await page.getByRole("tab", { name: "Economy" }).click();
    await expect(page.getByRole("tabpanel", { name: "Economy" })).toBeVisible();
    await page.waitForLoadState("networkidle");
  }],
  ["Heatmap", async (page) => {
    await openTab(page, "Heatmap");
    await expect(page.locator(".heat-key")).toBeVisible();
    await expect(page.getByText("Counting where players were...")).toHaveCount(0);
  }],
  ["Ask open", async (page) => {
    await openReview(page);
    await page.getByRole("button", { name: "Ask little homie" }).click();
    await expect(page.getByRole("complementary", { name: "Ask little homie" })).toBeVisible();
  }],
  ["Evaluation", async (page) => {
    await openReview(page);
    await page.getByRole("tab", { name: "Evaluation" }).click();
    await expect(page.getByRole("region", { name: "Evaluation" })).toBeVisible();
  }],
  ["Rounds pop-up", async (page) => {
    await openReview(page);
    await openRounds(page);
  }],
  ["Settings pop-up", async (page) => {
    await openReview(page);
    await openSettings(page);
  }],
  ["Snapshot dialog", async (page) => {
    await openReview(page);
    await page.getByRole("button", { name: /^Snapshot: .* players$/ }).first().click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Save to Evaluation" })).toBeVisible();
  }],
  ["Note bar", async (page) => {
    await openReview(page);
    await (await turnOnNoteBar(page)).fill("Their lurk goes mid");
  }],
  ["Evaluation full page", async (page) => {
    await openReview(page);
    const evaluation = await openEvaluation(page);
    await evaluation.getByRole("button", { name: "Full page" }).click();
    await expect(evaluationPanel(page)).toHaveAttribute("data-place", "full");
  }],
  ["Link copied", async (page) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await openReview(page);
    const evaluation = await openEvaluation(page);
    await evaluation.getByRole("textbox", { name: "Title", exact: true }).fill("Defense on Ascent");
    await evaluation.getByRole("button", { name: "Copy link" }).click();
    await expect(evaluation.getByRole("status").filter({ hasText: "Link copied" })).toBeVisible();
  }],
];

const variants = {
  "invented names": async () => {},
  "long names": useLongNames,
  // Only the review changes with the number of rounds.
  "full 24-round game": useFullGame,
} satisfies Record<string, (page: Page) => Promise<void>>;

for (const [variant, use] of Object.entries(variants)) {
  test.describe(variant, () => {
    for (const [screen, open] of screens) {
      if (variant === "full 24-round game" && (screen === "Library" || screen === "My team")) continue;
      test(screen, async ({ page }) => {
        await use(page);
        // Full page is there from the width of a tablet; a narrower window keeps the evaluation under the map.
        await sweep(page, `${screen} (${variant})`, () => open(page), screen === "Evaluation full page" ? 768 : 0);
      });
    }
  });
}

test.describe("error states", () => {
  test("service down", async ({ page }) => {
    let now = Date.now();
    await page.route(serviceRequest, async (route) => {
      // Simulate a connection failure after the retry budget has already elapsed.
      now += 121_000;
      await page.clock.setFixedTime(now);
      await route.abort("connectionrefused");
    });
    const failure = "The sample game could not be loaded. Reload the page in a minute to try again.";
    await sweep(page, "Library, service down", async () => {
      await page.goto("/library");
      await expect(page.getByRole("alert").first()).toHaveText(failure);
    });
    await page.goto(game);
    await expect(page.getByRole("alert").first()).toHaveText(failure);
    await expectPlainWords(page, "Review, service down");
  });

  test("a game that doesn't exist", async ({ page }) => {
    await sweep(page, "Review of a missing game", async () => {
      await page.goto("/library/games/not-a-game");
      await expect(page.getByText("Game not found.")).toBeVisible();
    });
  });

  test("a game that can't be read", async ({ page }) => {
    // The service's own answers for an unreadable game, in the Library and when the game is opened.
    await page.route("**/api/library/games", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.unreadable = [{ added: false, id: "invented-unreadable", reason: "The recorded final score could not be read.", missing: {} }];
      body.unreadable_games = 1;
      await route.fulfill({ response, json: body });
    });
    await page.route("**/api/games/practice.1.ascent", (route) => route.fulfill({
      status: 503, json: { detail: "The local match feed could not be read." },
    }));
    // A plain-text failure from something in between, as the development proxy sends (PR #46, "HTTP 500").
    await page.route("**/api/games/practice.1.ascent/rounds/**", (route) => route.fulfill({
      status: 500, contentType: "text/plain", body: "Internal Server Error",
    }));
    await sweep(page, "Library with an unreadable game", async () => {
      await page.goto("/library");
      await page.getByText("1 game couldn't be read").click();
      await expect(page.getByText("The recorded final score could not be read.")).toBeVisible();
    });
    await page.goto(game);
    await expect(page.getByText("The local match feed could not be read.")).toBeVisible();
    await expectPlainWords(page, "Review of an unreadable game");
  });
});

test.describe("touch Map key", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("shows Toxic Screen's maximum reach and unknown endpoint without hovering", async ({ page }) => {
    await page.route("**/api/games/practice.1.ascent/rounds/1", async (route) => {
      const response = await route.fetch();
      const timeline = await response.json();
      // Give the invented drill's first cast a screen and an aim.
      Object.assign(timeline.events.find((event: { kind: string }) => event.kind === "cast"), {
        ability_id: "toxic-screen", screen_deploy: true, cast_direction: { x: 0, y: 1 },
      });
      await route.fulfill({ response, json: timeline });
    });
    await openReview(page);
    await page.getByRole("button", { name: "Settings", exact: true }).tap();
    const key = page.getByRole("region", { name: "Map key" });
    await key.locator("summary").tap();
    const entry = key.getByText("Screen 60 m max, endpoint unknown");
    await expect(entry).toBeVisible();
    await entry.scrollIntoViewIfNeeded();
    await expect(entry).toBeInViewport({ ratio: 1 });
  });
});
