// @ts-check
import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, describe, it } from "vitest";
import noServiceRules from "./no-service-rules.js";
import noZeroFallback from "./no-zero-fallback.js";

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
});

// The invalid cases marked with a finding are the code Junie flagged, as it stood in that pull request.
tester.run("no-zero-fallback", noZeroFallback, {
  valid: [
    "const unplaced = layer ? layer.unplaced : null;",
    "const several = (data?.game_ids.length ?? 1) > 1;",
    "const name = player.name ?? null;",
    `// zero-ok: a tally of the kills listed, so a round starts at none.
     byRound.set(round, (byRound.get(round) ?? 0) + 1);`,
    `const box = {
       // zero-ok: with no review on screen the note keeps to the window's own edges.
       left: Math.max(0, box?.left ?? 0),
     };`,
    "const gap = parseFloat(style.columnGap) || 0; // zero-ok: a gap of \"normal\" takes no room, as 0 does.",
    `<svg>
       {/* zero-ok: before the map loads, the small map is framed unturned. */}
       <g transform={rotate(view?.rotation ?? 0)} />
     </svg>`,
  ],
  invalid: [
    // F299 (PR #54): unplaced deaths read as none on the Heatmap.
    { code: "const unplaced = layer?.unplaced ?? 0;", errors: [{ messageId: "zero" }] },
    // F431 (PR #71): a failed roster request made unchecked games look counted.
    {
      code: "const text = `Players recorded in ${overview?.games_with_players ?? 0} of ${gameCount(totalGames)}.`;",
      errors: [{ messageId: "zero" }],
    },
    // F446 (PR #71): roster coverage could exceed the games shown.
    { code: "const found = overview?.games_with_players ?? 0;", errors: [{ messageId: "zero" }] },
    { code: "const kills = player.kd?.kills || 0;", errors: [{ messageId: "zero" }] },
    // A marker with no reason, or one word, is not a reason.
    { code: "// zero-ok:\nconst found = overview?.games_with_players ?? 0;", errors: [{ messageId: "zero" }] },
    { code: "// zero-ok: fine\nconst found = overview?.games_with_players ?? 0;", errors: [{ messageId: "zero" }] },
    // The reason sits beside the line it is for, not anywhere above it.
    {
      code: "// zero-ok: a tally of the kills listed.\nconst a = 1;\nconst found = overview?.games_with_players ?? 0;",
      errors: [{ messageId: "zero" }],
    },
  ],
});

tester.run("no-service-rules", noServiceRules, {
  valid: [
    // The names, read from the one map keyed by the service's kinds.
    `export const kindNames = { pistol: "Pistol round", "full buy": "Full buy", "half buy": "Half buy", eco: "Eco" };`,
    `const bands = [{ id: "full", name: kindNames["full buy"], from: rule.full_buy_from }];`,
    // The service's own codes, as it sends them.
    `const full = buy.kind === "full buy";`,
    // The same numbers, meaning something else.
    "const timeout = 10_000;",
    "const typingPause = 500;",
    "const questionLimit = 500;",
    "const size = 400;",
    "const rounds = [1, 2, 13];",
    // A fallback that is not the service's field.
    "const several = (data?.game_ids.length ?? 1) > 1;",
    "const cellSize = data?.grid.cell_size ?? null;",
    `// service-value-ok: the service's schema gives this limit only in words, not as a number.
     export const snapshotDrawingsLimit = 200_000;`,
  ],
  invalid: [
    // F130, F135 (PR #43): the Economy chart named the buy levels itself.
    {
      code: `const bands = [
        { id: "full", name: "Full buy", from: rule.full_buy_from, to: top },
        { id: "half", name: "Half buy", from: rule.half_buy_from, to: rule.full_buy_from },
        { id: "eco", name: "Eco", from: 0, to: rule.half_buy_from },
      ];`,
      errors: [{ messageId: "kindName" }, { messageId: "kindName" }, { messageId: "kindName" }],
    },
    { code: "const label = <span>Half buy</span>;", errors: [{ messageId: "kindName" }] },
    { code: "const label = `Pistol round`;", errors: [{ messageId: "kindName" }] },
    // D-032: the rule that names the kind of round is the service's alone.
    { code: "const FULL_BUY_FROM = 17_500;", errors: [{ messageId: "value" }] },
    { code: "const full = value >= 17500;", errors: [{ messageId: "value" }] },
    { code: "const halfBuyFrom = 10_000;", errors: [{ messageId: "value" }] },
    { code: "const eco = loadoutValue < 10000;", errors: [{ messageId: "value" }] },
    { code: "const PISTOL_ROUNDS = [1, 13];", errors: [{ messageId: "value" }] },
    // The evaluation's limits, as the web app once kept its own copy of them.
    { code: "export const textLimit = 20_000;", errors: [{ messageId: "value" }] },
    { code: "export const blockLimit = 500;", errors: [{ messageId: "value" }] },
    { code: "const cellSize = 400;", errors: [{ messageId: "value" }] },
    // The Heatmap drew with its own square size before the answer came.
    { code: "const cellSize = data?.grid.cell_size ?? 400;", errors: [{ messageId: "standIn" }] },
    { code: "const radius = place?.place_radius || 1500;", errors: [{ messageId: "standIn" }] },
  ],
});
