# Data licensing

The GRID / Cloud9 hackathon data is proprietary and licensed only for building, demonstrating and judging this
project during the Hackathon Period. This repository contains **code only**. Read the data repo's `LICENSE.md` and
`AGENTS.md` before working with data; they control if anything here disagrees.

## Rules

1. **Never commit data or derivatives**, public or private repo alike (licence s.3(a); a private push is still
   redistribution). That covers the `.zst` feeds, decompressed `.jsonl`, copies of `meta/` or `series.csv`, Parquet
   extracts, DuckDB files, caches, per-round or per-cast tables, and generated public payloads.
2. The data repo lives **outside** this repo (`STL_DATA_DIR`, default `../stl-hackathon-2026-grid-starter`). Everything
   the app writes from it goes to the git-ignored `data/` folder.
3. **Aggregate metrics stay local too** until the public payload allowlist (below) exists, so nothing crosses the line
   by accident.
4. **No third-party AI processing of restricted data** beyond what licence s.4(c) allows: coding agents may process it
   on the developer's machine for this project, with training and retention opt-outs enabled. No embeddings, vector
   stores, cloud databases or hosted LLM features over GRID data.
5. **Use ends with the Hackathon Period** (licence s.6). No post-hackathon use of the data or derivatives that contain
   it.
6. No commercial use, no model training that outlives the project, no profiling of individuals (licence s.3(b), (d),
   (e)).

## Public mode vs local mode

| | Local mode | Public mode |
|---|---|---|
| Who | team members, judges who clone the repo and the data | anyone with the demo URL |
| Data | full permitted analysis from the local data repo | build-time aggregate JSON only |
| Round lists, per-cast points, player positions | yes | **no**, unless the organisers approve per-round excerpts in writing |
| Cast maps | individual casts | binned zones, >= 2 casts per cell (the case the organiser ruling covered) |
| API | FastAPI bound to `127.0.0.1` | none; static files |

Public mode is what a public export of GRID data would have to meet; none exists. Today's hosted site holds no GRID data
at all: it runs the FastAPI service on two invented games, so its round lists and positions are invented too (D-030).

Public-mode safety is enforced in the **payload**, not the UI: restricted fields must be absent from the generated
JSON, bundles, network responses, browser storage and logs. Hiding elements with CSS or a frontend flag does not count.

## Organiser ruling on file

Devpost topic 45930 (recorded in the research repo's `reports/phase4/product_development_handoff.md`, section 0): a
hosted public demo may serve **aggregate** statistics derived from GRID data (licence s.4(b)); screenshots and video
are fine. VALORANT per-round excerpts (round lists, per-cast points) are "small excerpts" territory and were not
cleared. Treat the ruling's exact scope as controlling; do not generalise it.

## Open licensing tasks (before any public deployment)

- [ ] Re-read the current licence and Official Rules.
- [ ] Ask the organisers whether per-round excerpts may appear in the public demo; file the answer here with a link.
- [ ] Confirm the aggregate export conditions and any minimum cell size beyond ">= 2 casts".
- [ ] Confirm map image permissions (Riot assets) and record the source of each asset.
- [ ] Confirm that Riot's ability text may stay in this public repository. It is in
      `web/src/map/data/ability-descriptions.json`, from valorant-api.com (D-049), and is not match data.
- [ ] Confirm post-hackathon handling of the hosted demo.

## Guard rails in this repo

- `.gitignore` carries the data repo's recommended entries plus all local output folders.
- `scripts/check_no_restricted_data.py` blocks data file types, `data/` contents, generated payloads, files over
  512 KB and, when the data repo is present, any real GRID series ID in a tracked text file. It runs as a pre-commit
  hook (`git config core.hooksPath .githooks`) and in CI (`--all`).
- `scripts/check_no_restricted_data.py --built web/dist` checks the built web app: only pages, scripts,
  styles, fonts and pictures may be in it, and no real series ID.
- `scripts/check_hosted_site.py` checks the live sample site: the same rules on every file it serves, and every game,
  team and count it gives must be what the invented sample says. Run it before the submission and after any change to
  the hosting (`docs/TESTING.md`).
- Before every push: `git ls-files | grep -Ei '\.(zst|jsonl|parquet|sqlite|duckdb)$|stl-hackathon-2026-grid-starter'`
  must print nothing.
- If data was ever committed, deleting it in a new commit is not enough: stop, tell the team, rewrite history before
  pushing, and inform the organisers if it was already pushed.
