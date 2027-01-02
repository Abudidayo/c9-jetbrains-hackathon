# Testing

Run the restricted-data guard from the repository root:

```sh
python3 scripts/check_no_restricted_data.py --all
```

CI (`.github/workflows/ci.yml`) runs it on every push to `main` and every pull request. With the GRID data repo
present locally (`STL_DATA_DIR`), the same command also scans for real series IDs.

Two more commands check what gets published. Run both by hand. The first needs a finished web build. The second reads
the live sample site, so run it from the version of `main` that is live. It takes about a minute, or more when the
site is asleep.

```sh
python3 scripts/check_no_restricted_data.py --built web/dist
uv run --locked --directory service python ../scripts/check_hosted_site.py
```

CI also runs the tests for the Junie review script (`docs/junie-review.md`):

```sh
python3 -m unittest discover -s scripts -p 'test_*.py'
```

The service workflow runs Ruff and pytest against the invented sample games. Run the same checks locally with
the [service development commands](../service/README.md#development).

## Service checks for missing and bad data

Three checks in `.github/workflows/ci-service.yml` catch the two service-side mistakes Junie found most often. All
three use only the invented practice game (`service/sample`), with invented fields added in
`service/tests/invented_variants.py`.

### Missing data is never zero

`service/tests/test_missing_inputs.py` replaces Junie's "Missing data shown as zero, empty or confirmed" category.
It takes away one input of the invented game at a time: every field of the match feed, the ability file and the game
index, removed, set to null or blanked, and every team, player, game or round result dropped from a full report.
About 1,250 variants. For each one it asks every route and every Little homie counting tool, and each answer must be:

- the same as with the full game,
- an error for that game with a sentence (404, 422 or 503, never a 500), or
- different and saying more is unknown: a new null with its reason in `missing`, an excluded or left-out round, an
  unreadable game, an unplaced or untimed event, or a time marked as not recorded.

A number, list or status that turns into another known value with nothing marked unknown fails. The list of fields
is the invented game itself, and `test_every_field_the_reader_uses_is_varied` fails when the reader starts using a
field the invented game lacks. `OPEN` in the test lists the gaps found but not fixed yet, each with its reason; when
one is fixed, its variants fail until the entry goes.

```sh
cd service
uv run --locked pytest tests/test_missing_inputs.py          # about 2 minutes
uv run --locked pytest tests/test_missing_inputs.py -k money # only the variants that take money away
```

CI runs the variants in two parallel jobs (`MISSING_INPUT_SHARD=1/2` and `2/2`). To fix a failure, read the variant's
name (the input taken away) and the read that hid it, then make that code return null with a reason, or exclude the
round with a reason, instead of a value. Don't add the variant to `OPEN` unless the fix is out of scope, and say why.

### Bad input breaks only that item

`service/tests/test_malformed_inputs.py` replaces Junie's "Malformed input crashes or blocks too much" category. A
Library holds two invented games, and each case breaks the second one: truncated or corrupt feed files, a line that is
not JSON, wrong types, text, infinite or far-off coordinates, bad dates, duplicate IDs and index rows, a missing or
unreadable file. Nothing may answer 500. The broken game gets a 404, 422 or 503 with a sentence, or an answer judged
as the missing-data check judges one. The good game answers exactly as before and stays in every list.

```sh
cd service && uv run --locked pytest tests/test_malformed_inputs.py
```

To fix a failure, catch the error where that one game or item is read, and answer with the documented error or a
null with a reason for it. Never let one game's error reach the others.

### No zero fallbacks

`scripts/check_zero_fallbacks.py` reads the syntax of `service/scouter/**` and fails on code that turns a missing
value into zero: `x or 0`, `.get(key, 0)`, `.pop(key, 0)`, `getattr(obj, name, 0)`, `next(items, 0)`, `default=0`,
`value if value is not None else 0`, and a class field that starts at `0`. Ruff has no rule for these. It backs up
the missing-data check, which can't see a fallback when the full game's value is already 0.

```sh
cd service && uv run --locked python ../scripts/check_zero_fallbacks.py
```

To fix a failure, keep the missing value as None and give its reason. If zero really is the truth, such as a tally
that starts at nothing counted or a text offset, mark the line with `# zero-ok: <why zero is true here>`, on the line
or alone on the line above. The reason needs a few words; a bare `# zero-ok` fails.

## Web checks

`.github/workflows/ci-web.yml` runs these beside the web app's lint, unit tests and build. Like the service checks,
they use only the invented practice game (`service/sample`).

### Browser checks

The `browser` job runs Playwright (`web/playwright.config.ts`, pinned in `web/package-lock.json`) against two copies
of the app started from this checkout: the hosted sample site (`VITE_SCOUTER_HOSTED=1 VITE_SCOUTER_DEMO=1`), served by
`web/e2e/hosted_service.py` with stand-ins for Auth0 and OpenAI, and a coach's own app with sign-in, served by
`web/e2e/local_service.py` with a stand-in for Auth0 and an invented collection made from the sample in a temporary
folder. They use ports
8791, 8792, 5791 and 5792, never the usual 8000 and 5173, so a copy of the app you have running is never read. The
checks take about six minutes on a laptop, so GitHub runs them in four parts side by side (`--shard=1/4` and so on).
GitHub's machines have no map pictures and draw few frames a second, so the checks that need either skip themselves
there: run them on a laptop with the pictures installed.

```sh
cd web
npx playwright install chromium   # once
npm run e2e                       # everything
npx playwright test --project=checks   # only the checks' own tests, on small invented pages
npx playwright test hosted.screens -g Heatmap   # one screen
```

Every state little homie can be in is on a test page, `/little-homie.html` on the web app's dev server (`npm run dev`).
The app does not link to it, the build leaves it out, and `web/e2e/hosted.little-homie.spec.ts` checks it.

A failure names the screen, the width, the rule, the element and how to fix it. `web/test-results/` keeps a trace of
each failed test (`npx playwright show-trace <trace.zip>`); CI keeps it as the `browser-checks-report` artifact.

#### Layout sweep

Replaces Junie's "Layout overflow, clipping or overlap at some screen sizes" category. `web/e2e/hosted.screens.spec.ts`
and `web/e2e/local.screens.spec.ts` open every screen: sign in, My team, Library, Add a game, the review's Replay,
Utility, Stats (Duels and Economy), Heatmap, Ask open and Evaluations, the snapshot dialog, the note bar, the
evaluation's full page and its "Link copied" notice. Each is
read at 320, 390, 768, 1024, 1280 and 1640 px, and again with long team and map names and with a full 24-round game
(both made from the sample inside the test, `web/e2e/support/longNames.ts` and `fullGame.ts`). `web/e2e/support/inspect.ts`
fails on:

- `page-scroll` and `off-screen`: the page scrolls sideways, or something sits past the edge of the window;
- `clipped-text`: a box with hidden overflow cuts its text off with no ellipsis;
- `broken-word` and `overlapping-text`: a word split across lines, or two pieces of text drawn over each other;
- `overlap`: two buttons, links or fields on top of each other;
- `sideways-scroll`: a box scrolls sideways without `data-scrolls-sideways`, the mark of a scroller that is meant;
- `squeezed-map`: the review map drawn smaller than 200 px.

To fix a failure, give the named element room at that width: let text wrap, give a flex or grid child
`min-width: 0` and an ellipsis (with the full text in `title`), or stack the boxes. If a box is meant to scroll
sideways, mark it `data-scrolls-sideways`. `web/e2e/checks.spec.ts` holds past findings as small pages that must
fail (F072, F074, F274, F306, F395, F397, F402, F440) and their fixed versions that must pass.

#### Plain words

Replaces Junie's "Jargon or raw codes in the product UI" category. The same sweep, and the error states (service
down, a game that doesn't exist, a game that can't be read, a plain-text 500 from the proxy, a wrong password),
read every visible text, label, `title`, `alt` and placeholder, and `web/e2e/support/wording.ts` fails on raw codes
(`SIDE_UNSPECIFIED`), event names (`timeExpired`), HTTP statuses, IDs, `undefined`, `null`, `NaN`,
`[object Object]`, developer commands (`npm`, `uv run`) and data words (payload, endpoint, schema, JSON). Each rule
names the pull request whose findings it comes from, and `web/e2e/checks.spec.ts` replays them (F078, F080, F207,
F210, F248, F249, F291, F312). To fix a failure, say it the
way a coach would ("Side unknown", "The local match service isn't running"), and keep codes and statuses out of text
on screen.

#### Invented label

Replaces Junie's "Invented sample not labelled as invented" category. `web/e2e/hosted.invented.spec.ts` checks that
every game the hosted API lists, adds and opens says `source: "invented"`, and that the header's About button says so on
every page, at a phone width too (D-065). `web/e2e/local.invented.spec.ts` checks the coach's
own app: the sample in the collection is invented in the API and can't be added to the Library, whether it is picked
from its own folder, from a copy of it, or as a single file. To fix a failure, carry `source` from the service to the
screen, and keep the About button on every page that shows a sample game.

#### Map zoom

`web/e2e/hosted.zoom.spec.ts` checks the map zoom (D-067) at 1440 and 1920 px wide and on a phone: the wheel keeps the
place under the pointer still, the buttons and keys zoom, dragging moves the map but never out of sight, and the zoom
stays across tabs, rounds and playback. While zoomed, a drawing lands where it was drawn, the heat map names the square
under the pointer, and a snapshot box saves exactly its part. To try it by hand, zoom in on Replay at 4x playback, and
draw, erase and take a snapshot while zoomed.

### Web and service never drift

Replaces part of Junie's "Web disagrees with the service" category. The `web` job regenerates
`web/src/api/schema.ts` and `web/src/api/limits.ts` from `service/openapi.json` (`npm run generate:api`) and fails on
any difference, and `service/tests/test_service.py` fails when the live schema differs from `service/openapi.json`.
To fix a failure, export the schema from the service, then run `npm run generate:api` in `web` and commit both.

### Service rules in the web app

Replaces the rest of "Web disagrees with the service". The lint rule `scouter/no-service-rules`
(`web/eslint-rules/no-service-rules.js`, run by `npm run lint` on `web/src`) fails on a copy of a rule the service
owns (D-024, D-032):

- a value from `web/eslint-rules/serviceRules.js` written as a number: the buy-level thresholds, the pistol rounds,
  the Heatmap square size and the evaluation limits, such as `const fullBuyFrom = 17_500`;
- a number standing in for a field the service sends, such as `data?.grid.cell_size ?? 400`;
- a name for a kind of round outside `kindNames` in `web/src/review/stats/economy.ts` (F130, F135).

`web/eslint-rules/serviceRules.test.js` reads each value from the service's own file, so the list can't fall behind
the service. To fix a failure, read the value from the answer (`rule.full_buy_from`, `grid.cell_size`), from
`web/src/api/limits.ts`, or from `kindNames`. When the service doesn't publish a value yet, keep the copy with
`// service-value-ok: <why>` on the line above, and ask for the service to publish it.

### Zero fallbacks in the web app

Replaces the web side of "Missing data shown as zero, empty or confirmed". The lint rule `scouter/no-zero-fallback`
(`web/eslint-rules/no-zero-fallback.js`) fails on `?? 0` and `|| 0` in `web/src/review` and `web/src/games`, which
once showed unplaced deaths as none (F299) and unchecked games as counted (F431, F446).

```sh
cd web && npm run lint && npx vitest run eslint-rules
```

To fix a failure, keep the value missing and say so on screen ("Not recorded"). If zero is really the truth, such as
a tally that starts at none or a pixel offset, put `// zero-ok: <why zero is true here>` on the line or in the
comment right above it. The reason needs a few words; a bare `// zero-ok:` fails.

## Rules

- Tests use invented data only; never commit a test fixture built from GRID data (`fixtures/synthetic/README.md`).
- Every count the app shows is worked out in one tested place (`docs/ARCHITECTURE.md`, "Numbers").
- Each Linear issue lists its own "Done when" checks. Cover them with tests in the same pull request.
