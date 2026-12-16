// @ts-check

/**
 * The rules the Python service owns (DECISIONS D-024, D-032), so the web app never writes their values itself. It
 * reads them from the answer, as `rule.full_buy_from`, or from the generated `src/api/limits.ts`.
 *
 * `constant` names the value in `file`; serviceRules.test.js reads the service's file and fails when a value here no
 * longer matches it. `words` says where a common number counts as this rule: when the name it is given, or what it is
 * compared with, has one of them. A number with no `words` is distinctive enough to count wherever it is written.
 *
 * @type {{ constant: string; file: string; value: number | number[]; what: string; use: string; words?: RegExp }[]}
 */
export const serviceRules = [
  {
    constant: "FULL_BUY_FROM",
    file: "service/scouter/economy.py",
    value: 17_500,
    what: "the loadout value a full buy starts at",
    use: "`rule.full_buy_from` from the economy answer",
  },
  {
    constant: "HALF_BUY_FROM",
    file: "service/scouter/economy.py",
    value: 10_000,
    what: "the loadout value a half buy starts at",
    use: "`rule.half_buy_from` from the economy answer",
    words: /buy|eco|loadout|credit|money|value|band|level|spend/i,
  },
  {
    constant: "PISTOL_ROUNDS",
    file: "service/scouter/economy.py",
    value: [1, 13],
    what: "the pistol rounds",
    use: "`rule.pistol_rounds` from the economy answer, or a buy's `kind`",
  },
  {
    constant: "CELL_SIZE",
    file: "service/scouter/heatmap.py",
    value: 400,
    what: "the size of a Heatmap square",
    use: "`grid.cell_size` from the Heatmap answer",
    words: /cell|square|grid/i,
  },
  {
    constant: "TEXT_LIMIT",
    file: "service/scouter/store.py",
    value: 20_000,
    what: "the most characters one evaluation text holds",
    use: "`textLimit` from src/api/limits.ts, generated from service/openapi.json",
  },
  {
    constant: "BLOCK_LIMIT",
    file: "service/scouter/store.py",
    value: 500,
    what: "the most blocks one evaluation holds",
    use: "`blockLimit` from src/api/limits.ts, generated from service/openapi.json",
    words: /block/i,
  },
  {
    constant: "SNAPSHOT_DRAWINGS_LIMIT",
    file: "service/scouter/store.py",
    value: 200_000,
    what: "the most drawing one snapshot keeps",
    use: "a limit the service publishes in service/openapi.json",
  },
  {
    constant: "PLACE_RADIUS",
    file: "service/scouter/places.py",
    value: 1_500,
    what: "how near a callout a place is named after it",
    use: "the place names the service sends",
    words: /place|radius|callout|near/i,
  },
];

/**
 * How the web app names each kind of round on screen, keyed by the service's `kind`. Only `kindNames` in
 * src/review/stats/economy.ts writes these names (F130, F135: the Buy levels chart once had its own copy).
 */
export const kindDisplayNames = ["Pistol round", "Full buy", "Half buy", "Eco"];
